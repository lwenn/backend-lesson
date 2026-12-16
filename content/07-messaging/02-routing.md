---
id: routing
title: Exchange、Binding 与队列拓扑
summary: 出票和统计都要收到订单事件，应该开两个消费者还是两个队列？
---

## 路由发生在入队前

生产者将消息交给交换机，交换机按类型和绑定键选择队列。同队列多个消费者分担工作，不会每人收到一份。独立业务需要独立队列和确认进度。

同一笔创建订单事件既要触发出票，也要进入报表。若让报表程序和出票程序竞争同一个队列，一条事件可能只被报表取走。正确组织方式是让交换机把匹配的消息分别路由到两个队列。每个队列独立保存进度，出票队列里再放两个相同职责的 Worker 分担负载。

## 动手验证

```text
orders (topic)
  order.created  → ticket.issue → worker A / B
  order.*        → analytics    → writer
  order.refunded → refund.audit → auditor
```

在 RabbitMQ 的 topic 交换机里，路由键按点号分段。绑定规则 `order.*` 只接受 order 后恰好一段，`order.#` 可接受零段或多段。调试时先暂停消费者，在独立练习队列各发一条消息，看队列计数增量。恢复消费后再对比每个处理器拿到的事件编号。

## 独立练习

分别投递 order.created、order.refunded 和 order.vip.created。统计队列收到几条？怎样让第三条也进入统计？

## 参考解答

星号只匹配一个单词，因此前两条进入统计。使用 order.# 可以匹配多段，但要限制事件类型并处理未知版本。绑定配置是交付契约的一部分。

## 官方参考

- [www.rabbitmq.com](https://www.rabbitmq.com/docs/exchanges)
