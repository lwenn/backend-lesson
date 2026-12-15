---
id: trace-async
title: 跨队列的 Trace 传播
summary: API 受理只需 30ms，用户却等了 20 秒才看到出票结果。
---

## 传播上下文而非进程内对象

发布端把 traceparent 注入消息头，消费端提取后为处理创建跨度。长时间排队或批量处理时可用 Span Link 关联原请求。业务消息号负责去重，Trace ID 仅用于观测。

## 动手验证

```text
t=0      API 接收
t=30ms   订单提交
t=500ms  Relay 发布
t=19s    Worker 收到
t=20s    出票完成
```

## 独立练习

假设各节点时钟已校准，分别计算发件箱等待、队列等待和消费耗时。如果链路采样丢掉了这条请求，还能靠什么定位？

## 参考解答

约 470ms、18.5 秒和 1 秒。瓶颈主要在队列消费之前。用最老未消费时间、消费者活跃数和按业务号检索的结构化日志复核。统计整体 SLO 不依赖稀疏 Trace。

## 官方参考

- [opentelemetry.io](https://opentelemetry.io/docs/concepts/context-propagation/)
