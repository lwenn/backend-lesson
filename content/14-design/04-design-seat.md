---
id: design-seat
title: 从无座库存扩展到选座
summary: 同一张座位图被两人同时打开，怎样保证不重卖、多座不死锁且超时能安全收回？
---

## 将资源从数量改成唯一座位

无座抢票只需要对同一行库存做 `remaining = remaining - 1`；一旦引入具体座位图，资源粒度就变成了 `(event_id, seat)` 唯一行，状态分为**可售**、**预留（带持有人与过期时间 `reserved_until`）**和**已售**。

当买家一次勾选**多个连座**（例如 `A4` 和 `A3`）时，有两个必须同时守住的并发约束：
1. **去重并按 `seat` 升序加锁防死锁**：若买家甲按 `A3 -> A4` 顺序更新、买家乙按 `A4 -> A3` 顺序更新，高并发下极易在数据库触发双向行锁等待死锁。应用层必须先对座号去重并严格按字典序升序排列（先锁 `A3`，再锁 `A4`）。
2. **整单原子回滚**：若申请 2 个座位，SQL 更新受影响行数只有 1 行（说明其中 1 个已被抢走），必须立即 `ROLLBACK` 整笔事务，绝不能只给用户锁半套连座。

## 动手验证：在 PostgreSQL 演练单座抢占与多座防死锁

以下命令请在 **PostgreSQL（`psql`）** 会话中执行（用到了 `CREATE TEMP TABLE` 与 `RETURNING *` 语法）。首先验证两名买家争抢同一座位，以及基于 `reserved_until < now()` 的超时抢占规则：

```sql PostgreSQL · 单座争抢与超时抢占
CREATE TEMP TABLE seats (
  event_id       int NOT NULL,
  seat           text NOT NULL,
  holder         int,
  reservation    bigint,
  reserved_until timestamptz,
  sold           boolean NOT NULL DEFAULT false,
  PRIMARY KEY (event_id, seat)
);

INSERT INTO seats (event_id, seat) VALUES (1, 'A3'), (1, 'A4');

-- 买家 7 与买家 8 同时尝试预留 A3（仅当无人持有、或旧预留已过期且未售出时允许抢占）
UPDATE seats
SET holder = 7, reservation = 100, reserved_until = now() + interval '5 minutes'
WHERE event_id = 1 AND seat = 'A3'
  AND NOT sold
  AND (holder IS NULL OR reserved_until < now())
RETURNING *;

-- 买家 8 在有效期内尝试抢同一座位（影响行数应为 0）
UPDATE seats
SET holder = 8, reservation = 101, reserved_until = now() + interval '5 minutes'
WHERE event_id = 1 AND seat = 'A3'
  AND NOT sold
  AND (holder IS NULL OR reserved_until < now())
RETURNING *;
```

接着验证**多座连购升序锁定与整体回滚**（如果数组里任一座已被他人持有，受影响行数不足，事务必须回滚）：

```sql PostgreSQL · 多座按 seat 升序加锁与回滚检查
BEGIN;
-- 应用层先将 ['A4', 'A3'] 排序为 ['A3', 'A4']，SQL 层也按 seat 升序锁行
WITH target AS (
  SELECT event_id, seat
  FROM seats
  WHERE event_id = 1 AND seat = ANY(ARRAY['A3', 'A4'])
    AND NOT sold
    AND (holder IS NULL OR reserved_until < now())
  ORDER BY seat ASC
  FOR UPDATE
)
UPDATE seats s
SET holder = 9, reservation = 105, reserved_until = now() + interval '5 minutes'
FROM target t
WHERE s.event_id = t.event_id AND s.seat = t.seat
RETURNING s.seat;
-- 应用层检查返回行数：本例 A3 已被买家 7 占用，只返回 1 行（A4）< 2，必须执行 ROLLBACK;
ROLLBACK;
```

通过 `ORDER BY seat ASC FOR UPDATE` 保证所有事务都按统一顺序申请行锁，彻底消除交叉死锁；而检查返回行数不足即 `ROLLBACK`，则确保连座要么全成功、要么全不占。

## 实验：识别释放后重新预留的同一座位

继续在同一个 PostgreSQL 会话中执行：模拟用户 7 的 `reservation=101` 超时释放后，用户 7 自己又重新发起了一笔 `reservation=102` 的新预留，此时迟到的 `101` 支付回调到达：

```sql PostgreSQL · 用预留版本号隔离迟到回调
-- 1. 绑定第一次预留编号 101
UPDATE seats SET holder = 7, reservation = 101, reserved_until = now() + interval '5 minutes'
WHERE event_id = 1 AND seat = 'A3';

-- 2. 模拟超时释放（释放条件必须带上 reservation = 101）
UPDATE seats SET holder = NULL, reservation = NULL, reserved_until = NULL
WHERE event_id = 1 AND seat = 'A3' AND reservation = 101 AND NOT sold;

-- 3. 同一用户 7 重新预留，获得新编号 102
UPDATE seats SET holder = 7, reservation = 102, reserved_until = now() + interval '5 minutes'
WHERE event_id = 1 AND seat = 'A3' AND holder IS NULL AND NOT sold;

-- 4. 迟到的旧回调（携带 reservation = 101）尝试确认售出：影响行数必须为 0
UPDATE seats SET sold = true
WHERE event_id = 1 AND seat = 'A3' AND holder = 7 AND reservation = 101 AND NOT sold
RETURNING *;

SELECT holder, reservation, sold FROM seats WHERE event_id = 1 AND seat = 'A3';
```

第 4 条 `UPDATE` 必须返回 0 行，最后的 `SELECT` 仍应显示 `holder=7, reservation=102, sold=false`。若确认售出时不校对 `reservation` 版本号而只看 `holder=7`，就会把已经过期的旧单支付错安在新预留头上。

## 独立练习

如果为预留加上 5 分钟有效期并允许超时自动抢占，为什么同一用户迟到的旧支付回调仍然不能只凭 `holder`（用户 ID）来确认出票？

## 参考解答

因为座位在超时释放或被抢占后，完全可能再次被**同一个用户**重新预留，此时 `holder` 依然是该用户，但已经属于一笔全新的预留会话。支付确认和主动释放都必须严格绑定唯一的 `reservation` 版本号、金额和当前状态；旧预留的迟到成功支付若校验失败，应转为资金异常单并触发原路退款，而不是把新预留直接核销。

## 验收清单

- [ ] 模拟两名买家领取同一座位，记录每次的更新行数。 <!-- id:design-seat-1 -->
- [ ] 补充预留编号，验证旧订单不能占用新的预留。 <!-- id:design-seat-2 -->

## 官方参考

- [PostgreSQL · UPDATE 与 RETURNING 用法](https://www.postgresql.org/docs/current/sql-update.html)
- [PostgreSQL · 显式锁定与死锁预防](https://www.postgresql.org/docs/current/explicit-locking.html)
