---
id: design-worker
title: 验证重复投递只产生一次出票
summary: 把“不会重复出票”变成一次可重放的故障实验。
---

## 选择最不利的中断点

沿用[可靠投递与事务发件箱](#read/outbox)定义的 `outbox_events`、`processed_events` 表结构，以及[异步出票与实时通知](#read/5.4)中 Worker 的原子去重 SQL（`WITH first_seen AS (INSERT INTO processed_events ... ON CONFLICT DO NOTHING ...)`）。现在我们要把理论变成可复现的故障实验：

```text 提交后 ACK 前崩溃时序
RabbitMQ                         Worker                          PostgreSQL
   |                                |                                 |
   |-- Deliver msg_id=e42 --------->|                                 |
   |                                |-- BEGIN TX -------------------->|
   |                                |   1. INSERT processed_events    |
   |                                |   2. UPDATE orders -> ISSUED    |
   |                                |<-- COMMIT OK -------------------|
   |                                |                                 |
   |         [ 注入崩溃点! ]        X  <-- 进程在此退出，未发送 ACK    |
   |                                                                  |
   |-- (连接断开，消息 Requeue)                                       |
   |-- Redeliver msg_id=e42 ------->| (新 Worker 启动)                |
   |                                |-- BEGIN TX -------------------->|
   |                                |   1. INSERT ON CONFLICT -> 0行  |
   |                                |   2. UPDATE 跳过 (affected=0)   |
   |                                |<-- COMMIT OK -------------------|
   |<-- Basic.Ack ------------------|                                 |
```

因为 RabbitMQ 无法感知 PostgreSQL 是否已经提交，所以**必须先提交数据库事务、再向 Broker 发送 ACK**，从而把“可能丢单”转化为“Broker 必然会重投同一条消息，交由数据库主键去重兜底”。

## 动手复现：环境变量钩子与 Delve 断点

不要只靠手速 `Ctrl+C` 碰运气，可以通过以下两种确定性方式精准卡在“提交后、ACK 前”崩溃：

1. **环境变量故障钩子（推荐在本地/CI 使用）**：在测试 Worker 的 `tx.Commit(ctx)` 之后、`delivery.Ack(false)` 之前加入受测试开关控制的退出点：

```go worker/consumer.go · 仅测试环境生效的崩溃钩子
if err := tx.Commit(ctx); err != nil {
	return err
}
if os.Getenv("DEBUG_CRASH_BEFORE_ACK") == "1" {
	slog.Warn("simulated crash after commit, before ack", "msg_id", msg.MsgID)
	os.Exit(1)
}
return d.Ack(false)
```

2. **Delve 调试器断点**：若不想改动业务代码，直接用 `dlv debug ./cmd/worker` 启动，在 `delivery.Ack` 所在行下断点（`b consumer.go:88`），等待触发断住后用 `kill -9` 强杀进程，模拟瞬间断电。

关闭环境变量或重启正常 Worker 消费完重投消息后，运行下列核对 SQL 验证唯一性：

```sql 核对去重表与订单发件箱一致
SELECT consumer, msg_id, count(*)
FROM processed_events
GROUP BY consumer, msg_id
HAVING count(*) > 1;

SELECT o.id, o.status, e.msg_id, p.msg_id AS processed
FROM orders o
JOIN outbox_events e ON e.order_id = o.id
LEFT JOIN processed_events p ON p.msg_id = e.msg_id AND p.consumer = 'issuer'
WHERE o.id = 42;
```

将 `42` 替换为真实实验订单号。第一条检查去重表主键未失效；第二条确认订单、发件箱与已处理记录三者对齐。**仅数据库最终一致还不够**，必须同时保存 Worker 两次收到 `e42` 的日志（第一次影响 1 行，第二次影响 0 行），才能证明重投真的发生过且被安全拦截。

## 独立练习

如果出票还需要调用第三方电子票务供应商的 HTTP 接口，那么 `processed_events` 里只有一行记录，能否证明供应商侧也只出票一次？

## 参考解答

不能。本地 PostgreSQL 事务无法把外部 HTTP 调用包进同一个原子提交里。必须把稳定的业务幂等键（如 `issue_req_id = order-42`）传给供应商，保存对方受理单号；对于网络超时结果未知的请求，应主动调用供应商查询接口或进入对账，绝不能用本地去重表代替外部系统的幂等保证。

## 官方参考

- [RabbitMQ · 消费者确认与手动 ACK](https://www.rabbitmq.com/docs/confirms#consumer-acknowledgements)
- [PostgreSQL · INSERT ON CONFLICT 幂等写入](https://www.postgresql.org/docs/current/sql-insert.html)
