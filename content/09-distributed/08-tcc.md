---
id: tcc
title: TCC 与库存预留
summary: 用 Try / Confirm / Cancel 把长事务拆成业务层显式预留状态，并写出幂等、空回滚与防悬挂的完整 SQL 与 Go 实现。
---

## 把数据库长锁变成显式业务预留状态

买票时用户可能有 5 分钟到 15 分钟的付款窗口，绝对不能把数据库的 `BEGIN ... FOR UPDATE` 行锁或 2PC 预备事务挂着等 15 分钟。**TCC（Try-Confirm-Cancel）**的核心思想，是把资源预留显式建模成业务表字段与状态机，使每一步都在**毫秒级本地短事务**内提交并立刻释放数据库连接：

- **Try（尝试冻结）**：检查余量并将库存从 `available` 划入 `held`（冻结中），写一条 `status='HELD'` 的预留凭证。
- **Confirm（确认提交）**：买家付款成功后，把 `held` 正式核销转为 `sold`（注意不可再扣 `available`）。
- **Cancel（取消释放）**：买家放弃或超时未付，把冻结的 `held` 退回 `available`，状态转为 `CANCELLED`。

```text TCC 状态流转与库存三栏变化（初始 available=10, held=0, sold=0）
                     Try(2): av-2, held+2
  [无记录] ──────────────────────────────────▶ [HELD] (8, 2, 0)
     │                                          │          │
     │ (空回滚)                   Confirm(2):   │          │ Cancel(2):
     │  写入 qty=0 取消占位       held-2,sold+2 │          │ held-2,av+2
     ▼                                          ▼          ▼
  [CANCELLED] ◀─────────────────────────────────┘       [CANCELLED] (10, 0, 0)
     ▲ (拒绝迟到的 Try，防悬挂)                 [SOLD] (8, 0, 2)
```

## 建表 SQL 与三大难题控制表解法

真实分布式网络里超时重传与乱序随时发生，TCC 控制表 `tcc_reservations` 必须用唯一 `reservation_id` 守住**幂等**、**空回滚**与**防悬挂**三大经典难题：

```sql migrations/008_tcc_reservations.sql · TCC 预留控制表与库存守恒约束
CREATE TABLE inventory_buckets (
  event_id        BIGINT PRIMARY KEY,
  available_stock INT NOT NULL CHECK (available_stock >= 0),
  held_stock      INT NOT NULL CHECK (held_stock >= 0),
  sold_stock      INT NOT NULL CHECK (sold_stock >= 0)
);

CREATE TABLE tcc_reservations (
  reservation_id TEXT PRIMARY KEY,
  event_id       BIGINT NOT NULL REFERENCES inventory_buckets(event_id),
  qty            INT NOT NULL CHECK (qty >= 0), -- qty=0 允许用于空回滚防悬挂占位
  status         TEXT NOT NULL CHECK (status IN ('HELD', 'SOLD', 'CANCELLED')),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

| 经典难题 | 故障现场 | 为什么危险 | 控制表 + SQL 条件解法 |
| --- | --- | --- | --- |
| **幂等** | Confirm 或 Cancel 超时重发到达两次 | 重复扣减 `held` 或把一份库存退回两次 | 更新时带 `WHERE reservation_id=$1 AND status='HELD'`，影响 0 行后查出终态直接返回成功 |
| **空回滚** | Try 在半路丢包未落库，协调者直接发来 Cancel | 查不到 `HELD` 记录若直接报错，协调者会无限重试 | `INSERT ... ON CONFLICT DO NOTHING` 插入 `status='CANCELLED', qty=0` 占位并返回成功 |
| **悬挂** | 空回滚已插入 `CANCELLED` 占位，半小时后阻塞在网里的旧 Try 终于到达 | 若晚到的 Try 照常冻结，再也不会有人来 Confirm/Cancel，库存永久死锁 | Try 用 `ON CONFLICT (reservation_id) DO NOTHING` 抢插，若受影响 0 行查到 `CANCELLED` 直接拒单！ |

## Go Try / Confirm / Cancel 事务逻辑实现

下面代码展示了三个方法在 Go + PostgreSQL 短事务中的完整防线，注释标出了三大难题对应的每一行拦截点：

```go internal/service/tcc_inventory.go · 含幂等、空回滚、防悬挂的 TCC 核心逻辑
func (s *TCCService) Try(ctx context.Context, resID string, eventID int64, qty int) error {
	return s.inTx(ctx, func(tx pgx.Tx) error {
		// 1. 抢插 HELD 预留记录；若主键冲突则检查是「重复 Try」还是「已空回滚的悬挂 Try」
		tag, err := tx.Exec(ctx, `
			INSERT INTO tcc_reservations (reservation_id, event_id, qty, status)
			VALUES ($1, $2, $3, 'HELD') ON CONFLICT (reservation_id) DO NOTHING`, resID, eventID, qty)
		if err != nil { return err }
		if tag.RowsAffected() == 0 {
			var status string
			if err := tx.QueryRow(ctx, `SELECT status FROM tcc_reservations WHERE reservation_id=$1`, resID).Scan(&status); err != nil { return err }
			if status == "CANCELLED" { return ErrReservationSuspended } // 【防悬挂】：拒绝迟到的 Try 冻结库存！
			return nil                                                  // 【幂等】：status == 'HELD' 说明同请求重试，直接成功
		}
		// 2. 只有首次抢插成功才划转库存：available - qty, held + qty
		res, err := tx.Exec(ctx, `
			UPDATE inventory_buckets SET available_stock = available_stock - $2, held_stock = held_stock + $2
			WHERE event_id = $1 AND available_stock >= $2`, eventID, qty)
		if err != nil || res.RowsAffected() == 0 { return ErrInsufficientStock }
		return nil
	})
}

func (s *TCCService) Confirm(ctx context.Context, resID string) error {
	return s.inTx(ctx, func(tx pgx.Tx) error {
		var eventID int64
		var qty int
		// 只有处于 HELD 的记录才能转 SOLD（并发 Cancel 时后到一方受影响 0 行）
		err := tx.QueryRow(ctx, `
			UPDATE tcc_reservations SET status = 'SOLD', updated_at = now()
			WHERE reservation_id = $1 AND status = 'HELD' RETURNING event_id, qty`, resID).Scan(&eventID, &qty)
		if errors.Is(err, pgx.ErrNoRows) {
			var status string
			if err2 := tx.QueryRow(ctx, `SELECT status FROM tcc_reservations WHERE reservation_id=$1`, resID).Scan(&status); err2 == nil && status == "SOLD" {
				return nil // 【幂等】：已确认过直接返回成功
			}
			return ErrInvalidTCCState
		}
		if err != nil { return err }
		_, err = tx.Exec(ctx, `UPDATE inventory_buckets SET held_stock = held_stock - $2, sold_stock = sold_stock + $2 WHERE event_id = $1`, eventID, qty)
		return err
	})
}

func (s *TCCService) Cancel(ctx context.Context, resID string, eventID int64) error {
	return s.inTx(ctx, func(tx pgx.Tx) error {
		// 【空回滚占位】：若 Try 从未到达，先无害写入 CANCELLED(qty=0) 拦截未来迟到的 Try
		tag, err := tx.Exec(ctx, `
			INSERT INTO tcc_reservations (reservation_id, event_id, qty, status)
			VALUES ($1, $2, 0, 'CANCELLED') ON CONFLICT (reservation_id) DO NOTHING`, resID, eventID)
		if err != nil { return err }
		if tag.RowsAffected() == 1 { return nil } // 空回滚成功返回！
		// 若存在 HELD 记录，必须条件更新到 CANCELLED 才允许把 held 退回 available
		var qty int
		err = tx.QueryRow(ctx, `
			UPDATE tcc_reservations SET status = 'CANCELLED', updated_at = now()
			WHERE reservation_id = $1 AND status = 'HELD' RETURNING qty`, resID).Scan(&qty)
		if errors.Is(err, pgx.ErrNoRows) { return nil } // 【幂等】：已是 CANCELLED（若已 SOLD 应转退款单）
		if err != nil { return err }
		_, err = tx.Exec(ctx, `UPDATE inventory_buckets SET held_stock = held_stock - $2, available_stock = available_stock + $2 WHERE event_id = $1`, eventID, qty)
		return err
	})
}
```

## 独立练习

如果网络乱序导致某笔预留的 `Cancel` 比 `Try` 先到达库存服务，开发者偷懒把 `Cancel` 写成「查不到记录就直接 `return nil`（不往数据库写任何记录）」，最终会引发什么线上事故？

## 参考解答

会引发典型的**资源悬挂**事故：`Cancel` 没留痕迹就直接返回了成功，协调者认为整笔交易已经安全撤销，不再管它；几秒后原本卡在网络队列里的 `Try` 请求终于到达库存服务，发现库里既没有记录且余量充足，便把票冻结成了 `HELD`。由于后续再也不会有 `Confirm` 或 `Cancel` 来释放它，这部分库存就会被永久锁死直到人工清理。所以空回滚时必须落一条 `CANCELLED` 占位记录来阻断迟到的 `Try`。

## 官方参考

- [Apache Seata · TCC 模式原理与幂等、空回滚、悬挂控制](https://seata.apache.org/zh-cn/docs/user/modes/tcc-mode/)
- [Microservices.io · 分布式数据管理模式总览](https://microservices.io/patterns/data/)
