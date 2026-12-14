---
id: kafka
title: Kafka 分区、消费组与位点
summary: 为出票和分析各建一个消费组，观察同一条事件如何被两个下游独立读取。
extra: true
---

## 先确定顺序范围

Topic 被拆成多个 Partition。将 order_id 作为 Key，在分区数和分区策略不变时，同一订单通常被路由到同一分区。分区内有序，跨分区没有全局顺序。副本解决冗余问题，分区影响并行度。

## 消费位点表示什么

在常规消费者组中，一个分区同一时刻交给组内一个消费者。已提交 Offset 一般表示恢复时要读取的下一位置。重平衡会重新分配分区。并发处理时只能推进连续成功处理的前缀。

| 时刻 | 已完成 | 安全提交位置 |
| --- | --- | --- |
| 从 40 开始读 | 40、42 成功，41 仍处理中 | 41，重启后 42 可能重读 |
| 41 完成 | 40 到 42 全部成功 | 43 |
| 下一个位置是 50 | 已提交 43 | 位置差为 7，需结合处理耗时判断积压 |

## 从生产端到数据库

对比 acks=all、同步副本集合与 min.insync.replicas。生产者幂等能抑制特定发送重试造成的重复。即使 Kafka 的事务覆盖了读写 Topic 与提交位点，外部数据库的副作用仍要单独保证幂等。

## 官方参考

- [Kafka · 快速启动](https://kafka.apache.org/41/getting-started/quickstart/)
- [Kafka · 设计](https://kafka.apache.org/41/design/design/)
- [Kafka · 运维命令](https://kafka.apache.org/41/operations/basic-kafka-operations/)
