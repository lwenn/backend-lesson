---
id: '9.1'
title: 结构化日志、指标与调用链
summary: 落地 Logging（Go slog 结构化日志）、Metrics（Prometheus 指标暴露）与 Tracing（OpenTelemetry Trace-ID 链路追踪）。
---

## 从一次慢请求开始

用户反馈出票慢，先从指标判断是个例还是普遍现象。根据时间和路由查日志，取出 trace_id，再到追踪系统拆分 API、数据库和 Worker 的耗时。选择一条慢请求与一条正常请求做对照。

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

func LogRequest(ctx context.Context, traceID, path string, latencyMs int64, status int) {
	slog.InfoContext(ctx, "http_request",
		slog.String("trace_id", traceID),
		slog.String("path", path),
		slog.Int64("latency_ms", latencyMs),
		slog.Int("status", status),
	)
}
```

## 三种数据分别去哪里

本项目先用原生 Prometheus 指标和 OTel 链路，避免重复上报。扩展时可让 Collector 接收 OTLP 指标与日志，但需分别配置接收器、处理器、导出器和管道。

| 信号 | 数据路径 | 回答的问题 |
| --- | --- | --- |
| Metrics | Go /metrics → Prometheus → Grafana | 哪条路由从什么时候开始变慢？ |
| Logs | slog JSON → 本地文件或 Loki → Grafana | 该次请求的错误和上下文是什么？ |
| Traces | Go SDK → OTLP → Collector → Tempo 或 Jaeger | 究竟哪一段占用时间？ |

## 容易忽略的细节

- **Prometheus 高基数（High Cardinality）灾难**：绝对不要把 `user_id`、`order_id` 或原始 URL（带路径参数）作为 Metrics 的 Label，这会导致时序数据库内存瞬间爆炸。Label 只能是有限枚举值（如 `method`、`status_code`、路由模板 `/api/v1/orders/:id`）。

## 官方参考

- [Prometheus · Go 接入](https://prometheus.io/docs/guides/go-application/)
- [直方图与分位数](https://prometheus.io/docs/practices/histograms/)
