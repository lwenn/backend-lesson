---
id: outbox
title: 可靠投递与事务发件箱
summary: 用同一数据库事务绑定业务变更与待发事件，彻底消除先写库再发 MQ 之间的崩溃丢消息窗口。
---

## 为什么不能简单「先写库再发 MQ」

把订单持久化到 PostgreSQL 和把事件发到 RabbitMQ 跨越了两个独立系统，无法用单机事务把它们捆在一起。无论怎么调换这两步的顺序，中间都存在无法消除的崩溃窗口：

```text 跨系统双写的三个崩溃窗口
方案 A：先提交 DB，再发 MQ
  API ──▶ [1. DB COMMIT 订单 PENDING] ──X(进程崩溃 / 网络超时)──▶ MQ 未收到消息（死单）

方案 B：先发 MQ，再提交 DB
  API ──▶ [1. MQ 收到消息] ──▶ Worker 查库查不到订单（或随后 DB 回滚产生幻觉出票）

方案 C：在 DB 事务未提交前就发 MQ
  API ──▶ [1. 发 MQ] ──▶ [2. DB 事务持锁等待网络 I/O] ──▶ 连接池耗尽，或提交失败导致脏消息
```

事务发件箱（Transactional Outbox）把跨系统的交接拆成两步：API 只和同一个 PostgreSQL 交互，在扣库存、建订单的**同一事务**里把待发事件写入 `outbox_events` 表；提交之后，由独立的 Relay 转发进程定期扫描未发送事件，投递到 MQ 并标记完成。

```text 事务发件箱 + Relay 转发流程
  API 请求 ──▶ BEGIN
                 ├─ 扣减库存 + 插入 orders (PENDING)
                 └─ 插入 outbox_events (published_at = NULL)
               COMMIT ──▶ 立即返回 201 订单号
                              │
  Relay 进程 ◀────────────────┘ 轮询 WHERE published_at IS NULL
      │
      ├─▶ Publish 到 RabbitMQ（携带稳定 msg_id）
      └─▶ 收到 Broker Confirm 后回写 published_at = now()
```

只要订单提交成功，对应的发件箱记录必然在同一个事务快照里一起存在；即使 Relay 进程重启，未发送的记录依然留在数据库里等待补发。

## 建表迁移与部分索引

在 `migrations/002_outbox.sql` 中创建 `outbox_events` 与消费者去重表 `processed_events`。注意以下三个关键字段与索引设计：

- `payload JSONB` 与 `schema_version`：把消费所需载荷随事件一起持久化，避免 Relay 发消息前再去反查大表，同时允许事件结构安全演进。
- **部分索引（Partial Index）**：随着订单量增长，`outbox_events` 会积累数百万条已发送记录，而 Relay 每次只关心 `published_at IS NULL` 的极少数待发记录。用 `WHERE published_at IS NULL` 建部分索引能让轮询扫描体积始终维持在未发送量级。
- `processed_events` 联合主键 `(consumer, msg_id)`：同一个 `OrderCreated` 事件可能同时被出票 Worker 和报表 Worker 消费，按消费者名称隔离去重记录才不会互相拦截。

```sql migrations/002_outbox.sql
CREATE TABLE outbox_events (
  msg_id         TEXT PRIMARY KEY,
  order_id       BIGINT NOT NULL REFERENCES orders(id),
  kind           TEXT NOT NULL,
  schema_version INT NOT NULL DEFAULT 1,
  payload        JSONB NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at   TIMESTAMPTZ
);

-- 只索引尚未投递的记录，避免全表膨胀拖慢 Relay 扫描
CREATE INDEX idx_outbox_unpublished
  ON outbox_events (created_at, msg_id)
  WHERE published_at IS NULL;

CREATE TABLE processed_events (
  consumer     TEXT NOT NULL,
  msg_id       TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, msg_id)
);
```

## 在订单事务提交前写入事件

把事件插入语句直接放进下单事务里，复用同一个 `tx`。事件主键 `msg_id` 必须基于业务事实确定性生成（例如 `order-created-<orderID>`），确保重发与下游重投时标识不变。

```go internal/repo/order_repo.go · 事务内写发件箱
msgID := fmt.Sprintf("order-created-%d", orderID)
payload, err := json.Marshal(map[string]any{
	"msg_id":         msgID,
	"order_id":       orderID,
	"kind":           "OrderCreated",
	"schema_version": 1,
})
if err != nil {
	return 0, err
}

_, err = tx.Exec(ctx,
	`INSERT INTO outbox_events (msg_id, order_id, kind, schema_version, payload)
	 VALUES ($1, $2, $3, $4, $5)`,
	msgID, orderID, "OrderCreated", 1, payload,
)
if err != nil {
	return 0, err
}
// 由调用方随后执行 tx.Commit(ctx)
```

Relay 转发器轮询到未发布记录后，必须确认消息既到达 Broker 又成功路由到目标队列，才能执行 `UPDATE outbox_events SET published_at = now() WHERE msg_id = $1`。如何判断消息真正进队而不被静默丢弃，将在[下一节发布确认](#read/confirms)详细展开。

## 验证三个崩溃窗口

消费端把插入 `processed_events` 与更新 `orders` 状态放进同一个事务，提交后再发送消费端 ACK。按如下三个时刻人为中断进程，验证整个链路的容错效果：

| 中断时机 | 恢复时数据库现场 | 恢复机制与防重结果 |
| --- | --- | --- |
| 下单事务 `COMMIT` 前 | 订单、库存扣减与发件箱记录全部回滚 | 客户端凭原幂等键安全重试下单 |
| Relay 发到 MQ 后、回写 `published_at` 前 | `published_at` 仍为 `NULL` | Relay 再次投递同一 `msg_id`，消费端去重拦截 |
| Worker 出票提交后、发送 `ACK` 前 | 订单已变 `ISSUED`，`processed_events` 已记录 | Broker 重投消息，Worker 冲突跳过，直接 `ACK` |

## 容易忽略的细节

- **外部副作用仍需业务幂等**：发件箱只保证数据库与 MQ 之间不丢事件。如果出票调用了第三方核销接口并发生网络超时，重试时必须携带稳定的外部请求号，防止本地去重之外出现重复出票。
- **定期归档或清理已发布记录**：虽然部分索引保护了轮询性能，但长期保留数千万行已发布发件箱记录仍会占用磁盘，可按 `published_at` 定期清理或分区归档。

## 官方参考

- [Microservices.io · 事务发件箱模式](https://microservices.io/patterns/data/transactional-outbox.html)
- [PostgreSQL · 部分索引文档](https://www.postgresql.org/docs/current/indexes-partial.html)
