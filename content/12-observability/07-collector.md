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

接收器决定应用能用什么协议把数据送进来，处理器可以分批或筛选，导出器负责发送到目标。写在配置顶层只完成组件定义，还要在 service.pipelines.traces 中把它们连接起来。先用 debug 导出少量本地测试数据，可以把应用接入问题和后端存储问题分开。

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

在同一条流水线保留 debug 并增加后端导出器。发起一条带已知操作名的请求，记录采集器里看到的追踪编号，再用这个编号到后端查询。若后端端口与接收器端口混淆，导出器甚至可能把数据送回自己。

## 链路中断时按段检查

先核查 SDK 导出端点、采样和关闭逻辑，再查接收器监听地址与协议。debug 有数据而看板没有时，检查后端导出错误、服务名称和时间窗口。组件只声明不加入 pipelines 不会开始处理数据。

先核实数据是否进入采集器，再看拒绝、丢弃和发送失败计数。导出端拥塞时，应用仍可能正常完成请求，追踪却不完整。记录缺失区间，别把界面上看不到某次调用直接当成该调用没有发生。

## 容易忽略的细节

- 不同发行版组件名可能不同，旧版 OTLP gRPC 导出器常写作 otlp。按所用版本配置。debug 会输出详细内容，限用无敏感数据的本地实验。
- 启动时报告未知组件，先核对当前二进制是否包含该组件。能正常启动却没有数据，再沿接收、处理、导出逐段核对计数，并确认组件已加入对应信号的 pipeline。仅声明导出器不会让数据自动流向它。

## 官方参考

- [Collector · 快速启动](https://opentelemetry.io/docs/collector/quick-start/)
- [Collector · 配置](https://opentelemetry.io/docs/collector/configuration/)
