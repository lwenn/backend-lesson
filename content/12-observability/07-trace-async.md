---
id: trace-async
title: 跨队列的 Trace 传播
summary: API 受理只需 30ms，用户却等了 20 秒才看到出票结果。
---

## 传播上下文而非进程内对象

同步 HTTP 请求能靠请求头自动传播 `traceparent`，但在引入**事务发件箱（Outbox）**与异步消息队列后，API 提交完订单请求就已经结束了，真正发消息的是稍后运行的 Relay，消费出票的是另一个进程中的 Worker。如果不显式把追踪上下文序列化传过去，一条完整下单就会被拦腰斩断成两条互不认识的 Trace。

```text 跨发件箱与消息队列的 Trace 传播及 Span Link 时序
  [ API ]           [ Outbox 表 ]        [ Relay ]           [ MQ ]            [ Worker ]
     │ 1. Inject         │                   │                   │                  │
     ├──写入 traceparent─▶                   │                   │                  │
     │ (30ms 返回客户端)  │                   │                   │                  │
     │                   │◀─2. 轮询读出──────┤                   │                  │
     │                   │                   ├─3. Inject 到消息头─▶                  │
     │                   │                   │                   ├─4. 投递消息──────▶
     │                   │                   │                   │                  │ 5. Extract
     │                   │                   │                   │                  ├─▶ 新建 Span / Span Link
     │<────────────────── 异步等待与消费耗时可按统一 trace_id 完整对齐 ─────────────────▶│
```

处理模式分两种：若一条消息严格对应一次单笔请求，消费端可直接以提取出的父上下文继续往下生子 Span；若 Worker 采用**批量拉取**一次合并处理几十张订单，如果只挂在其中一笔订单下面会导致归因错乱，此时应新开一条批处理 Trace，并用 **`Span Link`** 同时关联这批所有来源请求的 `SpanContext`。

## Go `MapCarrier` 注入与提取示例

标准库与 MQ 客户端之间只需要一个实现了 `TextMapCarrier` 接口的载体（最简单的是 `otel/propagation` 自带的 `propagation.MapCarrier`，底层就是 `map[string]string`），即可把 `traceparent` 存入发件箱字段或 MQ 消息头：

```go internal/mq/trace_carrier.go
package mq

import (
	"context"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/trace"
)

// 1. 生产端（API / Relay）：把当前 ctx 中的 traceparent 注入消息头 map
func InjectTraceHeaders(ctx context.Context, headers map[string]string) {
	if headers == nil {
		return
	}
	otel.GetTextMapPropagator().Inject(ctx, propagation.MapCarrier(headers))
}

// 2. 消费端（Worker）：从消息头提取父上下文，创建延续子 Span（或改为 Link）
func StartConsumerSpan(ctx context.Context, headers map[string]string, op string) (context.Context, trace.Span) {
	parentCtx := otel.GetTextMapPropagator().Extract(ctx, propagation.MapCarrier(headers))

	// 单个消息延续链路：直接使用 parentCtx；
	// 若为批量消费，可改用 context.Background() 并传入 trace.WithLinks(trace.Link{SpanContext: trace.SpanContextFromContext(parentCtx)})
	return otel.Tracer("goticket/worker").Start(parentCtx, op, trace.WithSpanKind(trace.SpanKindConsumer))
}
```

注意业务幂等去重必须依赖稳定的业务消息 ID / 订单号，**`Trace ID` 仅用于可观测性关联，绝不能当作幂等键或业务主键**。

## 动手验证：拆分异步耗时区间

观察下面一组从完整 Trace 中提取出的关键时间点，计算真正的瓶颈所在：

```text 一次异步出票链路的时间戳快照
t=0      API 接收下单请求
t=30ms   订单与 Outbox 事务提交
t=500ms  Relay 扫描并发布到 MQ
t=19s    Worker 收到消息开始出票
t=20s    出票完成并更新状态
```

先逐段相减：HTTP 接口耗时 `30ms`，Outbox 轮询等待 `470ms`，MQ 队列排队等待 **`18.5 秒`**，Worker 实际处理出票仅 `1 秒`。显然瓶颈不在 API 也不在出票逻辑，而是 MQ 消费前出现了严重积压——应优先核查队列堆积量、Worker 活跃实例数以及 `prefetch`/未确认窗口。若各时间戳来自不同物理机器，先确认机器时钟已通过 NTP 对齐。

## 独立练习

假设各节点时钟已校准，如果链路尾部采样恰好丢掉了这条慢请求，还能依靠哪些观测手段定位这 `18.5 秒` 的队列积压？

## 参考解答

可结合队列监控指标（如 RabbitMQ Ready 消息数、`oldest_message_age` 最老未消费消息年龄、消费者活跃数）与按 `order_id` 检索的结构化日志（对比 API 提交日志与 Worker 消费日志的时间戳）复核。计算整体出票 SLO 时也不应依赖稀疏采样后的 Trace，而应采用全量指标或业务时间戳差值直方图。

## 官方参考

- [OpenTelemetry · 上下文传播与 TextMapCarrier](https://opentelemetry.io/docs/concepts/context-propagation/)
- [OpenTelemetry · Span Links 批处理关联规范](https://opentelemetry.io/docs/concepts/signals/traces/#span-links)
