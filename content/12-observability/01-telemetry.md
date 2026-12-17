---
id: '9.1'
title: 结构化日志、指标与调用链
summary: 落地 Logging（Go slog 结构化日志）、Metrics（Prometheus 指标暴露）与 Tracing（OpenTelemetry Trace-ID 链路追踪）。
---

## 从一次慢请求开始

用户反馈出票慢，先从 **Metrics（指标）** 判断是单个用户偶发还是整条路由全面变慢；再根据时间窗与路由去 **Logs（结构化日志）** 筛选慢请求，取出其中的 `trace_id`；最后拿着 `trace_id` 到 **Traces（链路追踪）** 拆分 API、数据库、消息队列和 Worker 各段耗时，挑一条慢请求与一条正常请求做对照。

```text 可观测性三支柱排障联动路径
  [ Metrics · 发现异常 ] ──▶ 确认 /api/orders P99 在 14:05 飙升（整体还是局部？）
           │
           ▼ 按时间窗 + route 检索
  [ Logs · 定位样本 ]   ──▶ 找到 latency_ms=1850 的日志，取出 trace_id="4bf9..."
           │
           ▼ 按 trace_id 展开跨度
  [ Traces · 拆解耗时 ]  ──▶ 对比各 Span：API 12ms | DB 15ms | MQ 排队 1820ms
```

为了与前面 Web 模块的[请求关联与结构化日志](#read/logging)保持口径一致，我们在全链路中统一使用 `route`（路由模板）、`latency_ms`（毫秒数值耗时）、`status`（状态码）与 `trace_id`（链路编号）这组字段：

```go internal/observability/logger.go
package observability

import (
	"context"
	"log/slog"
	"os"
)

func InitLogger() {
	// 生产环境强制输出 JSON 格式，便于 Loki / ELK 解析检索
	handler := slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		Level: slog.LevelInfo,
	})
	slog.SetDefault(slog.New(handler))
}

func LogRequest(ctx context.Context, traceID, route string, latencyMs int64, status int) {
	slog.InfoContext(ctx, "http_request",
		slog.String("trace_id", traceID),
		slog.String("route", route),
		slog.Int64("latency_ms", latencyMs),
		slog.Int("status", status),
	)
}
```

假设客服给出订单 42 和下单时间。先从指标面板看该时段下单路由的延迟分布，再用日志里的 `route` 与 `latency_ms` 筛出异常样本，最后沿 `trace_id` 在追踪系统还原完整调用树。指标保留宏观趋势，日志说明单次事件上下文，追踪展示各跨度之间的先后与重叠。

## 三种数据分别去哪里

本项目先用原生 Prometheus 指标和 OTel 链路，避免重复上报。扩展时可让 Collector 同时接收 OTLP 指标与日志，但需分别配置接收器、处理器、导出器和管道。

| 信号 | 数据路径 | 回答的问题 |
| --- | --- | --- |
| Metrics | Go `/metrics` → Prometheus → Grafana | 哪条路由从什么时候开始变慢？ |
| Logs | `slog` JSON → 标准输出 / Loki → Grafana | 该次请求的错误码和上下文是什么？ |
| Traces | Go SDK → OTLP → Collector → Tempo 或 Jaeger | 究竟哪一段跨进程调用占用了时间？ |

一次请求可能产生多条日志，但请求计数器只应在约定出口增加一次。先写清统计单位是 HTTP 请求、订单还是消费重试。两次请求共用同一个幂等键时，系统应记录两次 HTTP 尝试，业务成单指标却只能新增一笔订单。

## 容易忽略的细节

Prometheus 为每组不同的标签值保存独立时间序列。若有 5 个方法、20 个路由和 6 种状态码，单个指标就会产生 600 种组合。若把 `order_id` 或 `trace_id` 塞进指标标签，时间序列数量会随交易无限膨胀直至拖垮内存。**指标只保留有限基数的模板字段（如 `route`），把单笔订单标识和 `trace_id` 留在日志与追踪里**。

## 官方参考

- [Go · log/slog 结构化日志](https://pkg.go.dev/log/slog)
- [OpenTelemetry · 可观测性信号概览](https://opentelemetry.io/docs/concepts/signals/)
- [Prometheus · Go 应用指标接入](https://prometheus.io/docs/guides/go-application/)
