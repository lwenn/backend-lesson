---
id: otel
title: OpenTelemetry 与 Go 链路追踪
summary: 理解 API、SDK、OTLP 和 Collector 的分工，把一次下单拆成可以定位的 Span。
---

## 先把 SDK 接到 Collector

一条 Trace 描述一次请求跨越的所有步骤，其中每个独立计时的操作叫做 **Span**。比如一次下单共耗时 300ms，其中库存校验 80ms、落库创建订单 140ms。三段共享同一个 `trace_id`，各自拥有自己的 `span_id` 和父子层级关系，让我们直观看到操作是串行等待还是并发执行。

确认上一节[本地 Collector 与 Jaeger](#read/collector) 已在 `127.0.0.1:4317` 就绪后，安装下列 Go 依赖（API 负责创建 Span，SDK 负责采样与批量导出，OTLP 负责传输）：

```sh 准备依赖
go get go.opentelemetry.io/otel
go get go.opentelemetry.io/otel/sdk
go get go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracegrpc
go get go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp
```

## 初始化追踪并按路由模板命名 Span

在服务启动时调用 `Init`，并在进程优雅关闭阶段用带超时的独立 `context` 执行返回的 `Shutdown`，确保内存里缓冲的最后一批 Span 发送完毕。使用 `resource.Merge(resource.Default(), ...)` 保留默认运行时元信息与标准语义属性 `semconv.ServiceName`：

```go internal/telemetry/init.go
package telemetry

import (
	"context"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracegrpc"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.26.0"
)

func Init(ctx context.Context) (func(context.Context) error, error) {
	exp, err := otlptracegrpc.New(ctx,
		otlptracegrpc.WithEndpoint("127.0.0.1:4317"),
		otlptracegrpc.WithInsecure()) // 仅限本地回环实验
	if err != nil {
		return nil, err
	}
	res, err := resource.Merge(
		resource.Default(),
		resource.NewWithAttributes(
			semconv.SchemaURL,
			semconv.ServiceName("goticket-api"),
		),
	)
	if err != nil {
		return nil, err
	}
	tp := sdktrace.NewTracerProvider(
		sdktrace.WithResource(res),
		sdktrace.WithBatcher(exp),
	)
	otel.SetTracerProvider(tp)
	otel.SetTextMapPropagator(propagation.TraceContext{})
	return tp.Shutdown, nil
}
```

接入 HTTP 入口时，不要把所有请求都死板地叫成 `"goticket.http"`，而应使用**路由模板命名 Span**（如 `"POST /api/orders/:id"`），既能一眼分清接口，又不会因具体订单 ID 造成 Span 名称爆炸。在标准 `net/http` 中可借助 `otelhttp.WithSpanNameFormatter`（`r.Pattern` 在 Go 1.22+ 会返回匹配的路由模板），若使用 Gin 则可直接挂载 `otelgin.Middleware("goticket-api")` 自动提取 `c.FullPath()`。

## 在业务层新增子 Span 并安全提取 TraceID

Handler 把 `c.Request.Context()` 传入 Service，Service 再传给 Repository。注意：**只传 `ctx` 不会自动生成 SQL Span**，数据库或 Redis 调用需要单独插桩或手动起子 Span。

提取 `TraceID` 前务必先检查 `sc.IsValid()`（未启用追踪或采样上下文无效时不要打印全零无效 ID）；进入错误分支时，应**同时调用 `span.RecordError(err)` 记录错误事件与堆栈，并调用 `span.SetStatus(codes.Error, ...)` 标记 Span 失败状态**：

```go Service 层 · 子 Span 与日志联动片段
// 需导入 otel、codes、trace 与 log/slog
ctx, span := otel.Tracer("goticket/order").Start(ctx, "order.reserve")
defer span.End()

var traceID string
if sc := trace.SpanContextFromContext(ctx); sc.IsValid() {
	traceID = sc.TraceID().String()
}
slog.InfoContext(ctx, "reserve", slog.String("trace_id", traceID))

if err := repo.Reserve(ctx, eventID); err != nil {
	span.RecordError(err)
	span.SetStatus(codes.Error, "reserve failed")
	return err
}
return nil
```

`Start` 会返回携带着新子 Span 的派生 `ctx`，后续所有数据库和外部 HTTP 调用都必须传入这个新 `ctx`，才能在 Jaeger 瀑布图里挂到 `order.reserve` 下方。

## 跨进程传播简介

HTTP 协议天然通过请求头 `traceparent` 传播上下文；而跨 RabbitMQ、Kafka 或事务发件箱异步处理的耗时拆分与传播细节，将在下一节[跨队列的 Trace 传播](#read/trace-async)专题展开。

## 容易忽略的细节

- 本地联调建议使用全采样（默认 `AlwaysSample`）确保每条测试请求都可见；高并发生产环境通常改为按比例头部采样（如 `TraceIDRatioBased(0.05)`）或在 Collector 层结合尾部采样，压测时需同步监控 Collector 内存占用。
- 记录错误时勿把包含用户令牌、密码或敏感参数的原始错误信息直接写入 `RecordError`。

## 官方参考

- [OpenTelemetry · Go 语言入门指南](https://opentelemetry.io/docs/languages/go/getting-started/)
- [OpenTelemetry · 上下文传播规范](https://opentelemetry.io/docs/concepts/context-propagation/)
- [Go · OTLP gRPC 导出器文档](https://pkg.go.dev/go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracegrpc)
