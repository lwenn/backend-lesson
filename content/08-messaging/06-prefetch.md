---
id: prefetch
title: 消费预取与公平分配
summary: 新扩容的 Worker 闲着，老实例却囤满待处理消息？用 QoS 预取窗口与逐条 ACK 消除负载倾斜。
---

## 为什么默认配置会饿死新节点

RabbitMQ 默认的通道预取数 `prefetch_count = 0`（无上限），并且采用简单的轮询（Round-Robin）向当前在线的消费者推送消息。只要某个消费者连上了队列，Broker 就会一口气把积压消息全数推入它的本地缓冲区，直到内存见底。

```text 默认无上限预取 vs 有界预取（QoS）
默认 prefetch=0（无限预推）：
  Queue [m1..m100] ──▶ 老实例 Worker A（本地囤满 100 条，缓慢消化中）
  （5 秒后新实例 Worker B 上线）──▶ 队列已空，Worker B 长期空闲饿死！

开启 ch.Qos(10, 0, false)（每个消费者最多持有 10 条未确认消息）：
  Queue [m1..m100] ──┬─▶ Worker A（最多拿 10 条未 ACK，慢了就暂停推送）
                     └─▶ Worker B 上线后立刻分到后续 m11..m20，均衡分担积压
```

设置了有限的预取窗口（Prefetch Window）后，Broker 会统计每个消费者手里「已投递但尚未收到 ACK」的消息数。一旦达到上限就暂停向它推送，转而把新消息交给空闲实例。注意：如果消费者收到消息后先塞进进程内的无界 goroutine 队列并立刻调用 `Ack`，预取窗口就会失效。

## 用 Qos 与逐条 Ack 控制在途窗口

在 `amqp091-go` 中，消费前必须先调用 `ch.Qos(prefetchCount, 0, false)`，并在处理完数据库事务后调用 `msg.Ack(false)`：

```go internal/worker/consume.go · 预取与逐条确认
// 每个消费者最多同时持有 10 条未确认消息；global=false 表示仅限制当前通道/消费者
if err := ch.Qos(10, 0, false); err != nil {
	return err
}

msgs, err := ch.Consume("ticket.issue", "issuer-1", false, false, false, false, nil)
if err != nil {
	return err
}

for msg := range msgs {
	if err := handleMessage(ctx, msg.Body); err != nil {
		// 处理失败时按重试/死信策略 Nack，绝不跳过
		_ = msg.Nack(false, false)
		continue
	}
	// multiple 必须为 false：只确认当前这一条 DeliveryTag
	if err := msg.Ack(false); err != nil {
		return err
	}
}
```

为什么一定要避免 `msg.Ack(true)`（`multiple=true`）？当 Worker 内部使用多个 goroutine 并发处理这 10 条预取消息时，投递序号为 `5` 的慢任务还在写库，投递序号为 `6` 的快任务可能先完成。如果此时调用 `msg.Ack(true)`，RabbitMQ 会把序号 `<= 6` 的所有未确认消息（包括仍在运行的 `5`）全部当成已确认并删除；万一进程下一毫秒崩溃，任务 `5` 就彻底丢失了。因此并发场景下必须坚持 `multiple=false` 逐条确认。

## 案例推演

假设每个 Worker 开 4 个并发协程，单条出票平均耗时 100ms（忽略网络延迟，理想吞吐约 `4 / 0.1s = 40` 条/秒）：

- `prefetch = 1`：同一时刻最多只有 1 条在途，4 个协程有 3 个永远闲置，吞吐退化到约 10 条/秒。
- `prefetch = 4 ~ 8`：4 个协程都能吃满，略高于并发数的窗口（如 `8`）还能掩盖网络往返 RTT，让下一批消息提前抵达。
- `prefetch = 400`：不会让 Worker 长出 400 个工作槽，反而会在单机囤积大量待处理消息，加剧 OOM 与实例扩容时的负载不均。

## 独立练习

两个 Worker 实例各自设置 `prefetch = 20`，每条消息平均负载 2MB。估算两个实例在途消息占用的最低内存下限，并说明后续如何安全调优预取大小？

## 参考解答

在途消息体本身就会占用最高 `2 × 20 × 2MB = 80MB` 内存（尚未计入 JSON 反序列化和业务对象开销）。调优应从等于或略高于单实例工作协程数（如 `1.5x ~ 2x`）开始，逐步增大窗口并同步观测吞吐、Unacked 数量、进程内存与 P99 处理延迟，在吞吐不再提升前停住。

## 官方参考

- [RabbitMQ · 消费者预取机制（Prefetch）](https://www.rabbitmq.com/docs/consumer-prefetch)
- [amqp091-go · Go 客户端 API 文档](https://pkg.go.dev/github.com/rabbitmq/amqp091-go)
