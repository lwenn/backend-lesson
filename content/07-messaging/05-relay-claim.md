---
id: relay-claim
title: 多个 Relay 如何领取同一批事件
summary: 多实例并行扫描发件箱时，用 SKIP LOCKED 短事务配合租约时间与递增 epoch 防止重复派发和迟到覆盖。
---

## 缩短数据库持锁时间

当单实例 Relay 转发速率跟不上峰值时，需要部署多个 Relay 实例同时扫描 `outbox_events`。如果直接用普通 `SELECT` 查询待发记录，两个实例会拿到完全同一批订单反复投递；而如果在一个大事务里边锁行边访问 RabbitMQ，一旦网络抖动就会长时间占用数据库连接。

解法是把领取动作做成一个**极短的本地事务**，结合[租约与 Fencing Token](#read/lease) 的思想：

```text SKIP LOCKED 领取 + 租约与 epoch 防迟到覆盖
  Relay A ──▶ BEGIN; SELECT ... FOR UPDATE SKIP LOCKED (拿到 msg-1)
              UPDATE SET lease_until = now()+30s, epoch = 1 ──▶ COMMIT (立即释放行锁)
  Relay B ──▶ BEGIN; SELECT ... FOR UPDATE SKIP LOCKED (跳过已有租约的 msg-1, 拿到 msg-2)

  假设 Relay A 卡顿 40 秒，租约过期：
  Relay B ──▶ 再次领取 msg-1，写入新的 lease_until 与 epoch = 2
  Relay A ──▶ 终于收到旧 Ack，尝试回写 WHERE msg_id='msg-1' AND epoch=1 ──▶ 更新 0 行（安全拦截）
```

`FOR UPDATE SKIP LOCKED` 让并发执行的两个领取事务互不阻塞，各自跳过已经被锁住的行；提交后行锁立刻释放，改为由 `lease_until` 字段在应用层保护这批记录在租期内不被别的 Relay 重复领走。

## 动手验证

先为 `outbox_events` 添加租约到期时间 `lease_until` 和单调递增轮次 `epoch`（`epoch` 充当数据库内的 Fencing Token），然后用 CTE 一次完成挑行与续租：

```sql
-- 接续上一节 outbox_events，迁移只执行一次
ALTER TABLE outbox_events
  ADD COLUMN lease_until timestamptz,
  ADD COLUMN epoch bigint NOT NULL DEFAULT 0;

WITH picked AS (
  SELECT msg_id
  FROM outbox_events
  WHERE published_at IS NULL
    AND (lease_until IS NULL OR lease_until < now())
  ORDER BY created_at, msg_id
  LIMIT 20
  FOR UPDATE SKIP LOCKED
)
UPDATE outbox_events o
SET lease_until = now() + interval '30 seconds',
    epoch       = o.epoch + 1
FROM picked p
WHERE o.msg_id = p.msg_id
RETURNING o.msg_id, o.epoch;
```

`WITH` 子句选出未发布且无有效租约的最多 20 条记录，`UPDATE` 在同一语句中写入 30 秒租约和加一后的 `epoch`，并通过 `RETURNING` 返回本实例实际领到的消息和轮次。注意：当返回 0 行时，可能只是剩余记录正在其他 Relay 的租约内，不能误判为所有消息均已发完。

## 实验：让旧转发进程迟到

在独立练习库中插入一条未发布的订单事件（`published_at IS NULL`）。打开两个 `psql` 会话按顺序验证：

1. 在会话 A 执行上面的领取 CTE，记下返回的 `msg_id` 与 `epoch`（例如 `epoch = 1`）。
2. 立即在会话 B 执行同一条领取 CTE，观察结果应为空（因为租约 30 秒内有效）。
3. 等待 30 秒租约过期后，再次在会话 B 执行领取 CTE，此时会话 B 会领到该记录，且 `epoch` 递增为 `2`。
4. 切回会话 A，模拟它卡顿后终于收到 MQ Confirm，用旧的 `epoch = 1` 执行下方回写语句，确认更新行数为 0：

```sql Relay 收到发布确认后执行的参数化语句
UPDATE outbox_events
SET published_at = now(),
    lease_until  = NULL
WHERE msg_id = $1
  AND epoch = $2
  AND published_at IS NULL
RETURNING msg_id;
```

上述回写条件允许尚未被其他实例接管的迟到确认生效；如果业务严格要求租约到期后旧进程绝对不得回写，还可以把 `AND lease_until >= now()` 一并加入 `WHERE` 条件。设置 `lease_until` 时长时，必须大于单批 20 条消息发布与等待 Confirm 的 P99 耗时。

## 独立练习

第一次领取者暂停 40 秒后才收到发布确认，此时第二个进程已重新领取。写回时需要什么条件？

## 参考解答

更新条件必须同时包含 `msg_id = $1`、`epoch = $2` 和 `published_at IS NULL`。返回 0 行说明任务已被新一轮接手或已由新进程完成发布。数据库的 `epoch` 校验只能阻止旧进程覆盖元数据，无法撤回已经发到 RabbitMQ 的重复消息，最终仍需消费端靠 `msg_id` 去重。

## 验收清单

- [ ] 保留租期内和租期外的两次领取结果。 <!-- id:relay-claim-1 -->
- [ ] 用旧轮次写回，确认更新行数为零。 <!-- id:relay-claim-2 -->

## 官方参考

- [PostgreSQL · SELECT 与 SKIP LOCKED 语法](https://www.postgresql.org/docs/current/sql-select.html)
- [PostgreSQL · 显式锁与行级锁定](https://www.postgresql.org/docs/current/explicit-locking.html)
