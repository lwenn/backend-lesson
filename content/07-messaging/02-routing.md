---
id: routing
title: Exchange、Binding 与队列拓扑
summary: 理解四种 Exchange 路由规则与持久化配置，用 Go 与管理控制台搭建 RabbitMQ 拓扑。
---

## 路由发生在入队前

生产者把消息投递给交换机（Exchange），交换机本身不存消息，而是根据类型和绑定键（Binding Key）决定把消息复制到哪些队列。同一个队列里的多个消费者会竞争分担消息；如果出票和统计两项独立业务都需要收到同一笔订单事件，必须声明两个独立队列并分别绑定到交换机。

RabbitMQ 提供四种内置交换机类型，各自对应不同的匹配规则：

```text 四种 Exchange 路由示意图
1) direct（精确匹配路由键）
   routing_key="order.created" ──▶ [Exchange] ──(binding="order.created")──▶ Queue: ticket.issue

2) fanout（忽略路由键，广播到所有绑定队列）
   routing_key="" ──────────────▶ [Exchange] ─┬─▶ Queue: ticket.issue
                                              └─▶ Queue: cache.invalidate

3) topic（点号分段通配：* 匹配恰好一段，# 匹配零段或多段）
   routing_key="order.vip.created" ──▶ [Exchange] ─┬─(order.*)──X 不匹配（超过一段）
                                                   └─(order.#)──▶ Queue: analytics

4) headers（忽略路由键，按消息属性 Headers 匹配 x-match=all/any）
   headers={"region":"cn","vip":true} ──▶ [Exchange] ──(x-match=all, region=cn)──▶ Queue: cn.audit
```

在业务事件路由中，`topic` 和 `direct` 最常用。定义路由键时建议采用 `资源.动作` 的固定分段（如 `order.created`、`order.refunded`），把通配规则当作服务之间的契约来维护，避免随意拼接多段前缀导致绑定失效或误收无关事件。

## 队列持久化和消息持久化缺一不可

测试环境重启 RabbitMQ 后消息消失，通常是因为只配置了其中一个持久化开关：

- **拓扑持久化（`durable = true`）**：声明 Exchange 和 Queue 时把 `durable` 设为 `true`，保证 Broker 重启后交换机、队列和绑定关系元数据还在。
- **消息持久化（`DeliveryMode = amqp.Persistent`）**：发布消息时显式标明持久投递模式（值为 `2`），Broker 才会把消息落盘。只建持久化队列却发临时消息，重启后队列还在但消息全部清空。

需要注意，消息从写入内存到真正刷盘之间仍有极短窗口，因此持久化必须配合下一节的[发布确认（Publisher Confirms）](#read/confirms)才能让生产者确认 Broker 已经接管。

## 动手验证

下面用 `amqp091-go` 声明一个持久化的 `topic` 交换机 `orders.events`，创建两个持久化队列分别绑定 `order.created` 和 `order.#`，并发布一条持久化消息。在本地启动 RabbitMQ（默认 AMQP 端口 `5672`，管理控制台 `http://localhost:15672`）后运行代码：

```go cmd/topology/main.go
package main

import (
	"context"
	"log"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"
)

func main() {
	conn, err := amqp.Dial("amqp://guest:guest@localhost:5672/")
	if err != nil {
		log.Fatal(err)
	}
	defer conn.Close()

	ch, err := conn.Channel()
	if err != nil {
		log.Fatal(err)
	}
	defer ch.Close()

	// 1. 声明持久化 topic 交换机
	if err := ch.ExchangeDeclare("orders.events", "topic", true, false, false, false, nil); err != nil {
		log.Fatal(err)
	}
	// 2. 声明两个独立持久化队列并绑定不同规则
	bindings := map[string]string{
		"ticket.issue": "order.created",
		"analytics":    "order.*",
	}
	for queue, key := range bindings {
		if _, err := ch.QueueDeclare(queue, true, false, false, false, nil); err != nil {
			log.Fatal(err)
		}
		if err := ch.QueueBind(queue, key, "orders.events", false, nil); err != nil {
			log.Fatal(err)
		}
	}

	// 3. 发送持久化消息
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	err = ch.PublishWithContext(ctx, "orders.events", "order.created", false, false, amqp.Publishing{
		DeliveryMode: amqp.Persistent,
		ContentType:  "application/json",
		MessageId:    "order-created-42",
		Body:         []byte(`{"order_id":42}`),
	})
	if err != nil {
		log.Fatal(err)
	}
}
```

运行后打开 RabbitMQ 管理控制台（`http://localhost:15672`，默认账号 `guest`/`guest`），在 `Queues and Streams` 页面可以看到 `ticket.issue` 与 `analytics` 的 `Ready` 计数各增加 1。你也可以直接在控制台的 `Exchanges` → `orders.events` → `Publish message` 面板中手动填写不同 `Routing key`（例如 `order.created`、`order.refunded`、`order.vip.created`），观察两个队列各自的计数变化。

## 独立练习

如果先后通过控制台向 `orders.events` 投递 `order.created`、`order.refunded` 和 `order.vip.created`，按当前绑定规则 `analytics` 队列会收到几条？怎样修改绑定让第三条也进入统计，同时不干扰 `ticket.issue`？

## 参考解答

`order.*` 只匹配 `order.` 后面恰好一个单词，因此 `analytics` 只收到前两条（`order.created` 与 `order.refunded`），第三条因找不到匹配队列被静默丢弃。把 `analytics` 的绑定键改为 `order.#` 即可匹配零个或多个分段，且不会影响仅绑定 `order.created` 的 `ticket.issue` 队列。更改绑定后，统计消费者仍须能安全跳过不认识的新事件类型。

## 官方参考

- [RabbitMQ · 交换机与路由类型](https://www.rabbitmq.com/docs/exchanges)
- [amqp091-go · Go 客户端 API 文档](https://pkg.go.dev/github.com/rabbitmq/amqp091-go)
