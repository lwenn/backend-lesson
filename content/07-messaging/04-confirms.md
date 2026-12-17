---
id: confirms
title: 发布确认与不可路由消息
summary: Relay 收到 Broker 的 Ack 并不代表消息已进队列。用 Publisher Confirms 与 mandatory 捕捉路由失败。
---

## 确认对象不同

在 RabbitMQ 中，发送端最容易混淆两个概念：**发布确认（Publisher Confirms）**只证明 Broker 已经收下了这条发布请求；如果交换机存在但没有任何队列匹配该路由键，Broker 依然可以发回肯定确认（`Ack=true`），同时悄悄丢弃消息。

要让发送端感知「无路可走」的投递，发布时必须同时把 `mandatory` 设为 `true`。RabbitMQ 协议规定：当 `mandatory` 消息无法匹配任何队列时，Broker 会**先**发送一条 `basic.return` 把消息退回生产者，**然后**再发送 `basic.ack` 确认这次发布处理完毕。

```text Publisher Confirms + mandatory + basic.return 时序图
  Relay                       RabbitMQ Exchange             Target Queue
    │                                │                           │
    ├── Publish(mandatory=true) ────▶│ (查找绑定: 无匹配队列)     │
    │                                │                           │
    │◀─ 1. basic.return (Unroutable) ┤                           │
    │◀─ 2. basic.ack (DeliveryTag=1) ┤                           │
    │                                │                           │
    ├── 若匹配成功 ─────────────────▶├─ 写入持久化队列 ─────────▶│
    │◀─ basic.ack (DeliveryTag=1) ───┴───────────────────────────┘
```

正因为协议保证「先 Return 后 Ack」，发送端在收到 `basic.ack` 时不能直接认定投递成功，还必须确认此前没有收到同一条消息对应的 `basic.return`。如果只依赖 `Confirm` 而忽略 `NotifyReturn`，绑定误删期间所有发件箱记录都会被错误标记为 `published_at = now()`，造成静默丢单。

## 用 amqp091-go 实现可靠发布

在 `amqp091-go` 中，为发布通道开启 `ch.Confirm(false)` 后，可以注册 `NotifyPublish` 和 `NotifyReturn` 两个通道。注意每条消息在 `Publishing.MessageId` 中放入发件箱的 `msg_id`，这样发生 `Return` 时才能精确识别是哪条事件不可路由。

```go internal/relay/publisher.go · 发布确认与退回监听
if err := ch.Confirm(false); err != nil {
	return err
}

confirms := ch.NotifyPublish(make(chan amqp.Confirmation, 1))
returns := ch.NotifyReturn(make(chan amqp.Return, 1))

err := ch.PublishWithContext(ctx,
	"orders.events", // exchange
	"order.created", // routing key
	true,            // mandatory: 找不到目标队列时必须退回
	false,           // immediate: RabbitMQ 3.0+ 已废弃，固定 false
	amqp.Publishing{
		DeliveryMode: amqp.Persistent,
		ContentType:  "application/json",
		MessageId:    msgID,
		Body:         payload,
	},
)
if err != nil {
	return err
}

// 协议保证：若不可路由，basic.return 先于 basic.ack 到达
var unroutable bool
for {
	select {
	case ret := <-returns:
		if ret.MessageId == msgID {
			unroutable = true
		}
	case c, ok := <-confirms:
		if !ok {
			return fmt.Errorf("confirm channel closed before ack")
		}
		if !c.Ack || unroutable {
			return fmt.Errorf("publish failed: ack=%v unroutable=%v", c.Ack, unroutable)
		}
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
```

如果为了提升吞吐采用「连续发送多条再批量等待确认」的流水线模式，就不能只用单个布尔值判断 `unroutable`，而需要用发送序号 `DeliveryTag` 或 `MessageId` 维护在途映射表，在收到 `Return` 时记录该条消息失败，待 `Ack` 到来时再决定是回写 `published_at` 还是告警保留。

## 案例推演

在本地建立测试交换机 `orders.events`，先故意不绑定任何队列。开启 `Confirm(false)` 与 `mandatory=true` 后发一条消息，观察到 `returns` 通道立刻收到 `ReplyCode=312`（`NO_ROUTE`）的退回，紧接着 `confirms` 通道收到 `Ack=true`。随后绑定 `ticket.issue` 队列重发，此时只有 `Ack=true` 而无退回，Relay 才允许更新发件箱。

## 独立练习

Relay 在等待 `confirms` 确认到达前突然与 RabbitMQ 断线，重启后能否直接把这批发件箱记录标成 `published_at = now()`？

## 参考解答

不能。连接在确认到达前断开属于「结果未知」：Broker 可能已经收到并入队，也可能在网络半途丢包。此时绝不能标记为已发布，而应保留 `published_at IS NULL` 与原来的 `msg_id` 让下次轮询重发，依靠消费端去重表兜底重复消息。

## 官方参考

- [RabbitMQ · 发布确认与消费者确认](https://www.rabbitmq.com/docs/confirms)
- [amqp091-go · Go 客户端 API 文档](https://pkg.go.dev/github.com/rabbitmq/amqp091-go)
