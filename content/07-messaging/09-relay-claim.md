---
id: relay-claim
title: 多个 Relay 如何领取同一批事件
summary: 同时启动两个转发进程，希望并行扫描发件箱且不会永久占住任务。
---

## 缩短数据库持锁时间

使用 FOR UPDATE SKIP LOCKED 跳过其他事务已领取的行，在短事务中写入租约截止时间与领取轮次。提交后再访问 broker，避免长时间持数据库锁。

两个进程同时轮询最早的 20 条记录。如果只使用 SELECT，可能拿到相同的一批。使用 FOR UPDATE 后，行在事务结束前被锁住。加 SKIP LOCKED 后，后来的领取者会跳过正被锁住的行，继续寻找其他任务。事务提交后行锁就释放，后续靠租约字段表示这批消息已有领取者。

## 动手验证

```sql
-- 接续上一节 outbox_events，迁移只执行一次
ALTER TABLE outbox_events
  ADD COLUMN lease_until timestamptz,
  ADD COLUMN epoch bigint NOT NULL DEFAULT 0;

WITH picked AS (
 SELECT msg_id FROM outbox_events WHERE published_at IS NULL
 AND (lease_until IS NULL OR lease_until < now())
 ORDER BY created_at, msg_id LIMIT 20 FOR UPDATE SKIP LOCKED
) UPDATE outbox_events o
SET lease_until = now() + interval '30 seconds', epoch = o.epoch + 1
FROM picked p WHERE o.msg_id = p.msg_id RETURNING o.msg_id, o.epoch;
```

WITH 先找出未发布且可领取的行，UPDATE 在同一条语句内写入新的截止时间和轮次。RETURNING 返回的是本次实际取得的编号与轮次。没有行返回时可能有任务正在别人手中，不能仅据此判定所有消息都已发布。

## 实验：让旧转发进程迟到

在独立练习库里保留一条未发布的订单事件。先执行一次领取，记下消息编号和轮次。马上在第二个会话再执行 WITH 语句，结果应为空。等租约过期后再试，第二次成功领取的轮次应比上次多 1。

```sql Relay 收到发布确认后执行的参数化语句
UPDATE outbox_events SET published_at = now(), lease_until = NULL
WHERE msg_id = $1 AND epoch = $2 AND published_at IS NULL
RETURNING msg_id;
```

用第一次领取的轮次代入 $2，确认旧进程无法标记新任务。这里允许尚未被重新领取的迟到确认生效。若业务要求到期立即失效，还需检查 lease_until。选租期时要测量整批发布耗时，包括队列拥塞和确认延迟。

## 独立练习

第一次领取者暂停 40 秒后才收到发布确认，此时第二个进程已重新领取。写回时需要什么条件？

## 参考解答

按事件 ID、当前 epoch 和未发送状态更新。零行表示已有新轮次或事件已经发布。数据库令牌只能避免旧领取者覆盖状态，不能撤回已经发给 broker 的重复消息。

## 验收清单

- [ ] 保留租期内和租期外的两次领取结果。 <!-- id:relay-claim-1 -->
- [ ] 用旧轮次写回，确认更新行数为零。 <!-- id:relay-claim-2 -->

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/sql-select.html)
