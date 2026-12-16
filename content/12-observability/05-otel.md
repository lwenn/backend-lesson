---
id: otel
title: OpenTelemetry 与 Go 链路追踪
summary: 理解 API、SDK、OTLP 和 Collector 的分工，把一次下单拆成可以定位的 Span。
---

## 先把 SDK 接到 Collector

一条 Trace 描述一项工作跨越的多个步骤，每一个计时的步骤叫 Span。比如请求总共用了 300ms，库存查询耗时 80ms，创建订单耗时 140ms。三段共享一个 trace_id，每段另有自己的 span_id，父子关系让排查者知道这些工作是并行还是串行。

安装下列 Go 依赖。API 用来创建 Span，SDK 决定如何采样与批量发送，OTLP 负责传输。先完成[本地 Collector 配置](#read/collector)，再运行示例。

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

TracerProvider 持有采样和发送配置。服务入口创建请求跨度，后续函数沿 Context 找到当前跨度。批量导出能减少对业务请求的影响，但进程立即退出可能来不及发送最后一批。关闭服务时，应为导出器单独保留一段收尾时间。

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

Start 返回的是包含新跨度的上下文，应把它传给后面的数据库调用。函数退出时结束跨度。若只创建子跨度却继续传入旧 ctx，下一级可能被错误地挂到父级，时间线就很难说明谁在等待谁。记录错误时还要检查错误文本里是否含有敏感字段。

## 跨进程与异步队列

HTTP 依靠 traceparent 传播。将消息头适配成 TextMapCarrier，发送前 Inject，消费时 Extract。单条消息可延续父上下文，批量处理可用 Span Links 关联多个来源。发件箱模式可在写入时保存允许传播的上下文。

消费者在另一个进程中运行，无法直接读取生产者的内存。发送前编码追踪元数据，接收时提取并继续建立处理跨度。若一批工作合并了多个上游请求，可用链接记录多个来源，避免把整批工作归在其中一张订单下面。

## 容易忽略的细节

- 在测试环境用全采样观察链路。真实流量下评估头部采样的开销与漏样，若要按慢请求做尾部采样，需要将同一 Trace 的 Span 送到相同的决策位置。
- 头部采样在请求刚开始时做决定，那时还不知道它最终会有多慢。尾部采样等待一段时间后再决定保留哪些链路，需要缓存尚未结束的跨度。压测时同时记录内存用量和迟到跨度的比例。

## 官方参考

- [OTel · Go 入门](https://opentelemetry.io/docs/languages/go/getting-started/)
- [上下文传播](https://opentelemetry.io/docs/concepts/context-propagation/)
- [Go · OTLP 导出](https://pkg.go.dev/go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracegrpc)
