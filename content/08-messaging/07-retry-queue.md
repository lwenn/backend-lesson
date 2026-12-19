---
id: retry-queue
title: 延迟重试与死信处理
summary: 区分瞬时错误与永久坏消息，用 TTL 分档重试队列和死信交换机（DLX）实现退避重试与隔离。
---

## 按失败类型分流与退避拓扑

如果消费者遇到下游超时，立刻调用 `Nack(false, true)` 把消息重新放回原队列，同一毫秒它又会被自己拿回来，迅速把正常出票流打满；而如果遇到 JSON 格式错误或字段校验失败，重试一万次也不会成功，只会把工作队列堵死。

正确的做法是按错误性质分流：**瞬时依赖故障**进入延迟重试队列退避一段时间再回到工作队列；**永久错误或超出最大重试次数**的消息直接转入死信隔离队列（`parking` / DLQ）告警并人工介入。

```text 失败分流 + TTL/DLX 延迟重试拓扑
                                    ┌── 瞬时错误 (第 1 次) ──▶ Queue: retry.5s  (TTL=5s, DLX=orders.events)
                                    │                                  │ (到期后自动重投)
  Queue: ticket.issue ──▶ Worker ───┼── 瞬时错误 (第 2 次) ──▶ Queue: retry.30s (TTL=30s, DLX=orders.events)
         ▲                          │                                  │ (到期后自动重投)
         └──────────────────────────┴──────────────────────────────────┘
                                    │
                                    └── 永久错误 / 重试耗尽 ──▶ Queue: ticket.parking (人工审计与重放)
```

注意：**千万不要在同一个重试队列里对每条消息单独设置不同的 TTL（Per-message TTL）**。RabbitMQ 只会检查队列**头部**第一条消息是否过期。如果一条 TTL=30s 的消息排在一条 TTL=5s 的消息前面，即便 5 秒已过，后面的消息依然被死死卡住无法触发死信回流（即 **队头阻塞，Head-of-Line Blocking**）。因此必须按固定延迟档位拆分独立队列（如 `retry.5s`、`retry.30s`），并在队列级别统一配置 `x-message-ttl`。

## 声明带 DLX 与 TTL 的重试队列

下面的 `amqp091-go` 代码展示了如何声明工作队列和 `retry.5s` 重试队列。由于 `retry.5s` 没有消费者在线，消息进入后静静等待 5 秒到期，随后经由 `x-dead-letter-exchange` 携带指定路由键回到主工作交换机。

```go internal/mq/retry_topology.go · 声明延迟重试队列
// 1. 声明死信中转交换机（或直接复用直连工作交换机）
if err := ch.ExchangeDeclare("orders.retry.dlx", "direct", true, false, false, false, nil); err != nil {
	return err
}
if err := ch.QueueBind("ticket.issue", "ticket.issue", "orders.retry.dlx", false, nil); err != nil {
	return err
}

// 2. 声明 5 秒延迟重试队列：队列级 TTL + 到期自动投递回工作队列
_, err := ch.QueueDeclare("ticket.retry.5s", true, false, false, false, amqp.Table{
	"x-message-ttl":             int32(5000),        // 统一 5000ms 过期，避免队头阻塞
	"x-dead-letter-exchange":    "orders.retry.dlx", // 到期后转交的交换机
	"x-dead-letter-routing-key": "ticket.issue",     // 重写路由键，使其回到 ticket.issue
})
```

当 Worker 决定把一条消息送入 `ticket.retry.5s` 或 `ticket.parking` 时，实际是先将携带累加后 `retry_count` 头的消息发布到目标队列并等待 `Confirm` 成功，**然后**才对原消息发送 `msg.Ack(false)`，否则中间崩溃会导致任务丢失。

## 动手验证

按上方的拓扑图追踪同一个 `msg_id`：

1. 模拟出票接口返回 `503`，Worker 读出消息头 `retry_count = 0`，将其发往 `ticket.retry.5s`（头更新为 `1`）并确认原消息。
2. 5 秒后消息自动回到 `ticket.issue`；若再次失败，则送往 `ticket.retry.30s`（头更新为 `2`）。
3. 将消息体改为缺字段的非法 JSON，Worker 解析失败识别为永久错误，不走重试队列，直接送入 `ticket.parking` 并触发告警。

## 独立练习

如果 Worker 在「把重试消息发往 `retry.5s`」与「向原队列发送 `Ack`」之间突然崩溃，怎样保证任务既不丢失也不会被无限翻倍执行？

## 参考解答

必须严格保持「先发往重试队列并收到发布确认（Confirm） → 再对原消息执行 `Ack`」的顺序。如果在 Confirm 之后、Ack 之前崩溃，Broker 会重新投递原消息，可能使同一轮重试产生两次投递；但这属于安全的「至少一次」范畴，依赖消费端基于稳定 `msg_id` 的数据库去重表或业务状态检查即可拦截重复副作用。

## 官方参考

- [RabbitMQ · 死信交换机（DLX）](https://www.rabbitmq.com/docs/dlx)
- [RabbitMQ · 消息与队列过期时间（TTL）](https://www.rabbitmq.com/docs/ttl)
