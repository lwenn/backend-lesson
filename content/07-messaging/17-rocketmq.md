---
id: rocket
title: RocketMQ 消息类型与消费重试
summary: 以 RocketMQ 5.x 为例，为通知、状态变化、超时关单和跨系统事件分别选消息类型。
extra: true
---

## 按需求选 Topic 类型

在本地使用匹配的 Topic 和客户端。NameServer 提供路由信息，Broker 保存消息，5.x 的 gRPC 客户端通常经 Proxy 接入。

| 业务动作 | 类型 | 约束与验证 |
| --- | --- | --- |
| 发送通知 | 普通消息 | 按业务事件 ID 去重，不能依赖全局顺序 |
| 订单状态变化 | FIFO 顺序消息 | 同一生产者串行发送，同一订单使用相同消息组 |
| 超时取消 | 定时消息 | 到期后重新检查订单状态与业务截止时间 |
| 订单确认后通知 | 事务消息 | 生产者实现事务状态检查，消费者仍需幂等 |

## 区分发送重试和消费重试

发送结果未知时，生产者重试可能产生重复。PushConsumer 返回失败和 SimpleConsumer ACK 超时会走不同的重试路径。记录消费组、事件 ID、尝试次数和最终状态，超过配置的次数后检查死信。

## 延时消息也会晚到

假设 14:00 创建订单，14:15 到期，14:14 已出票。14:16 收到延时消息时，只有仍在 PENDING 且确实过期的订单才允许取消。在同一事务内按受影响行数决定是否返还库存。

## 官方参考

- [RocketMQ · 顺序消息](https://rocketmq.apache.org/zh/docs/featureBehavior/03fifomessage/)
- [RocketMQ · 定时消息](https://rocketmq.apache.org/zh/docs/featureBehavior/02delaymessage/)
- [RocketMQ · 重试](https://rocketmq.apache.org/zh/docs/featureBehavior/10consumerretrypolicy/)
