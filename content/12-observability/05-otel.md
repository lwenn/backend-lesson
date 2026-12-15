---
id: otel
title: OpenTelemetry 与 Go 链路追踪
summary: 理解 API、SDK、OTLP 和 Collector 的分工，把一次下单拆成可以定位的 Span。
---

## 先把 SDK 接到 Collector

安装下列 Go 依赖。API 用来创建 Span，SDK 决定如何采样与批量发送，OTLP 负责传输。先完成下一节的本地 Collector 配置，再运行示例。

```sh 准备依赖
go get go.opentelemetry.io/otel/sdk/trace
go get go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracegrpc
go get go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp
```

## 初始化追踪并传播上下文

在启动服务时调用 Init，先处理错误。把 http.Server.Handler 换成 `otelhttp.NewHandler(r, "goticket.http")`。退出前用未取消且有限时的 Context 调用返回的关闭函数，等待批量导出完成。

```go internal/telemetry/init.go
package telemetry

import (
    "context"
    "go.opentelemetry.io/otel"
    "go.opentelemetry.io/otel/attribute"
    "go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracegrpc"
    "go.opentelemetry.io/otel/propagation"
    "go.opentelemetry.io/otel/sdk/resource"
    sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

func Init(ctx context.Context) (func(context.Context) error, error) {
    exp, err := otlptracegrpc.New(ctx,
        otlptracegrpc.WithEndpoint("127.0.0.1:4317"),
        otlptracegrpc.WithInsecure()) // 仅限本地回环实验
    if err != nil { return nil, err }
    res := resource.NewSchemaless(attribute.String("service.name","goticket-api"))
    tp := sdktrace.NewTracerProvider(
        sdktrace.WithResource(res), sdktrace.WithBatcher(exp))
    otel.SetTracerProvider(tp)
    otel.SetTextMapPropagator(propagation.TraceContext{})
    return tp.Shutdown, nil
}
```

## 在业务层新增子 Span

Handler 将 c.Request.Context() 传入 Service，Repository 继续传给数据库驱动。数据库操作需要手工 Span 或驱动插桩，传 Context 本身不会自动创建 SQL Span。

```go Service 层 · 代码片段
// 方法片段：导入 otel、trace、codes 与 log/slog
ctx, span := otel.Tracer("goticket/order").Start(ctx, "order.reserve")
defer span.End()
id := trace.SpanContextFromContext(ctx).TraceID().String()
slog.InfoContext(ctx, "reserve", "trace_id", id)
if err := repo.Reserve(ctx, eventID); err != nil {
    span.SetStatus(codes.Error, "reserve failed")
    return err
}
return nil
```

## 跨进程与异步队列

HTTP 依靠 traceparent 传播。将消息头适配成 TextMapCarrier，发送前 Inject，消费时 Extract。单条消息可延续父上下文，批量处理可用 Span Links 关联多个来源。发件箱模式可在写入时保存允许传播的上下文。

## 容易忽略的细节

- 在测试环境用全采样观察链路。真实流量下评估头部采样的开销与漏样，若要按慢请求做尾部采样，需要将同一 Trace 的 Span 送到相同的决策位置。

## 官方参考

- [OTel · Go 入门](https://opentelemetry.io/docs/languages/go/getting-started/)
- [上下文传播](https://opentelemetry.io/docs/concepts/context-propagation/)
- [Go · OTLP 导出](https://pkg.go.dev/go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracegrpc)
