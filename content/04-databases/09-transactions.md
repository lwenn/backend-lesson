---
id: '2.3'
title: 事务、隔离级别与并发锁
summary: 对比事务快照与行锁，判断两个请求争抢同一份库存时，哪些操作会等待，哪些会失败。
---

## ACID 与四大隔离级别

抢票下单至少要做两件事：扣减余票、写入订单。把它们放进一个数据库事务（Transaction），就是要保证四条 **ACID** 性质：

- **原子性（Atomicity）**：扣票与建单要么一起提交生效，要么在任意一步失败时全部回滚。
- **一致性（Consistency）**：事务前后必须守住业务不变量（如库存非负、总票数等于余票加有效订单数）。
- **隔离性（Isolation）**：并发事务之间不能互相看到未提交的中间碎片或破坏并发判断。
- **持久性（Durability）**：一旦返回 `COMMIT` 成功，即便下一秒断电，修改也已落入预写日志不会丢失。

不同隔离级别对并发异常的防护能力不同，SQL 标准定义了四种级别，而 PostgreSQL 的实现比标准更严格：

| 隔离级别 | 脏读（Dirty Read） | 不可重复读 | 幻读（Phantom） | 写偏斜（Write Skew） | PostgreSQL 实际行为说明 |
| --- | --- | --- | --- | --- | --- |
| `READ UNCOMMITTED` | 标准允许 | 允许 | 允许 | 允许 | PG 自动提升为 `READ COMMITTED`，绝不出现脏读 |
| `READ COMMITTED`（PG 默认） | 禁止 | 允许 | 允许 | 允许 | 每条语句获取新快照，同一事务内两次 `SELECT` 可能不同 |
| `REPEATABLE READ` | 禁止 | 禁止 | **PG 禁止** | 允许 | 事务首个查询固定快照；修改冲突行直接报 `40001` |
| `SERIALIZABLE` | 禁止 | 禁止 | 禁止 | **禁止** | 基于 SSI（可串行化快照隔离），跨行冲突报 `40001` 需重试 |

注意经典误区：即便在 `REPEATABLE READ` 下，两个事务各自读到两名值班员都在岗，随后分别把“自己的记录”改成离岗，仍可能造成无人值班（写偏斜）。遇到这类跨行约束，应锁定共同父记录或升级到 `SERIALIZABLE` 并做好整事务重试。

## 扣库存防超卖三套方案对比

如果先 `SELECT stock`，在 Go 内存里判断 `stock > 0`，再执行无条件 `UPDATE stock = stock - 1`，两个请求同时读到 1 后各自减 1，就会卖出 2 张票。根据业务复杂度，工程上通常在以下三种并发控制模式中选型：

| 方案 | 核心机制 | 并发表现与适用场景 |
| --- | --- | --- |
| 方案一：单条原子条件 `UPDATE` | 把 `available_stock >= $1` 写进 `WHERE`，靠数据库行锁串行判断最新值 | 往返最少、吞吐最高，最适合简单扣库存场景 |
| 方案二：悲观锁 `SELECT ... FOR UPDATE` | 事务开始先显式锁住目标行，阻塞其他写者直到提交 | 适合先读出来做复杂规则校验（如限购、优惠券叠加）后再写入 |
| 方案三：乐观锁（`version` CAS） | 不提前加锁，更新时带 `WHERE version = $ver` 校验是否被别人改过 | 冲突少时性能好；秒杀高冲突下 `RowsAffected == 0` 需区分冲突与售罄并重试 |

下面用 Go + `pgxpool` 给出三套完整实现对比（假设存在 `skus(id, stock, version, updated_at)` 表）：

```go internal/inventory/deduct.go
package inventory

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrOutOfStock = errors.New("insufficient stock")
	ErrConflict   = errors.New("version conflict, please retry")
)

// 方案一（推荐默认）：单条原子条件 UPDATE，利用行锁天然防超卖
func DeductAtomic(ctx context.Context, pool *pgxpool.Pool, skuID int64, qty int) error {
	if qty < 1 {
		return errors.New("invalid quantity")
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	tag, err := tx.Exec(ctx,
		"UPDATE skus SET stock = stock - $1, updated_at = NOW() WHERE id = $2 AND stock >= $1",
		qty, skuID,
	)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrOutOfStock
	}
	// 同事务内插入订单...
	return tx.Commit(ctx)
}

// 方案二：悲观锁 SELECT ... FOR UPDATE，适合读取后还需复杂业务校验的场景
func DeductPessimistic(ctx context.Context, pool *pgxpool.Pool, skuID int64, qty int) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var stock int
	if err := tx.QueryRow(ctx,
		"SELECT stock FROM skus WHERE id = $1 FOR UPDATE", skuID,
	).Scan(&stock); err != nil {
		return err
	}
	if stock < qty {
		return ErrOutOfStock
	}
	if _, err := tx.Exec(ctx,
		"UPDATE skus SET stock = stock - $1, updated_at = NOW() WHERE id = $2",
		qty, skuID,
	); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// 方案三：乐观锁（version CAS），先读版本号，更新时核对未被并发修改
func DeductOptimistic(ctx context.Context, pool *pgxpool.Pool, skuID int64, qty int) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var stock, version int
	if err := tx.QueryRow(ctx,
		"SELECT stock, version FROM skus WHERE id = $1", skuID,
	).Scan(&stock, &version); err != nil {
		return err
	}
	if stock < qty {
		return ErrOutOfStock
	}
	tag, err := tx.Exec(ctx,
		"UPDATE skus SET stock = stock - $1, version = version + 1, updated_at = NOW() WHERE id = $2 AND version = $3 AND stock >= $1",
		qty, skuID, version,
	)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrConflict // 版本已被并发推进，不能直接当成售罄
	}
	return tx.Commit(ctx)
}
```

在默认 `READ COMMITTED` 下执行方案一时，若最后 1 张票正被甲修改，乙的 `UPDATE` 会在行锁上等待；甲提交后，乙不会看自己的老快照，而是针对最新已提交行重新评估 `stock >= $1`，此时条件为假、返回 `RowsAffected() == 0` 判定售罄；若甲回滚，乙立刻扣票成功。方案三在极高并发抢同一行时会有大量请求撞上 `ErrConflict`，若不重试就会“少卖”，因此通常要加有限次数退避重试。

## 容易忽略的细节与练习

- **死锁预防**：事务 A 先锁商品 1 再锁商品 2，事务 B 先锁商品 2 再锁商品 1 就会形成等待环。批量购买多场次时，务必在代码里**按主键 ID 升序排序后再依次加锁**。
- **短事务铁律**：绝对不要在 `BEGIN ... COMMIT` 之间调用外部支付网关、发短信或等第三方 HTTP 响应。外部 I/O 会长时间霸占数据库连接与行锁，把局部抖动放大成全站雪崩。
- **思考练习**：为什么方案三里不能省掉 `SELECT` 时的 `stock < qty` 判断，而只靠 `UPDATE ... WHERE version = $3`？提示：如果别人刚刚把票买光并将版本推进，直接 `UPDATE` 会返回 0 行，必须先区分“真的没票”和“别人抢先一步但还有余票”。

## 官方参考

- [PostgreSQL · 事务隔离级别](https://www.postgresql.org/docs/current/transaction-iso.html)
- [PostgreSQL · 显式锁定与行级锁](https://www.postgresql.org/docs/current/explicit-locking.html)
