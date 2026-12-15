---
id: collector
title: OTel Collector 的接收、处理与导出
summary: 先在本机看到一条真实的 Span，再把它转发给追踪后端。
---

## 用 debug 导出器验证链路

在同一台主机用包含这些组件的 Collector 发行版运行 `otelcol --config=collector.yaml`。Go 程序走 OTLP/gRPC 4317，HTTP 接收端可用 4318。以下配置只接收追踪。

```yaml collector.yaml
receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 127.0.0.1:4317
      http:
        endpoint: 127.0.0.1:4318
processors:
  batch:
    timeout: 2s
exporters:
  debug:
    verbosity: detailed
service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [batch]
      exporters: [debug]
```

## 转发到 Tempo 或 Jaeger

先确保后端启用了 OTLP 接收。下例假设本地后端 gRPC 端口已映射为 14317，避免与 Collector 冲突。将片段合并到上面的 exporters 和 service，保留 receivers 与 processors。

```yaml 局部替换 · 使用提供 otlp_grpc 的发行版
exporters:
  debug: {}
  otlp_grpc/backend:
    endpoint: 127.0.0.1:14317
    tls:
      insecure: true
service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [batch]
      exporters: [debug, otlp_grpc/backend]
```

## 链路中断时按段检查

先核查 SDK 导出端点、采样和关闭逻辑，再查接收器监听地址与协议。debug 有数据而看板没有时，检查后端导出错误、服务名称和时间窗口。组件只声明不加入 pipelines 不会开始处理数据。

## 容易忽略的细节

- 不同发行版组件名可能不同，旧版 OTLP gRPC 导出器常写作 otlp。按所用版本配置。debug 会输出详细内容，限用无敏感数据的本地实验。

## 官方参考

- [Collector · 快速启动](https://opentelemetry.io/docs/collector/quick-start/)
- [Collector · 配置](https://opentelemetry.io/docs/collector/configuration/)
