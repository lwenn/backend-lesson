---
id: collector
title: OTel Collector 的接收、处理与导出
summary: 先用 Docker 启动 Collector 和 Jaeger，在本地看到一条真实的 Span 并理解管道流转。
---

## 理解 Collector 数据管道与本地启动

OpenTelemetry Collector 是独立于业务代码运行的遥测代理：应用只需把追踪统一发给本机 Collector，由 Collector 负责缓冲批量处理，再转发给 Jaeger、Tempo 或调试日志。这样做的好处是切换追踪后端或调整采样策略时，**完全不需要修改 Go 业务代码或重新编译服务**。

```text OTel Collector 内部管道流转
  [ Go API / Worker ] ──OTLP (gRPC :4317 / HTTP :4318)──▶ [ Receivers: otlp ]
                                                                   │
                                                                   ▼
  [ Jaeger (:14317 -> UI :16686) ] ◀── [ Exporters: otlp/backend, debug ] ◀── [ Processors: batch ]
```

先准备好下方的 `collector.yaml`，然后用两条 Docker 命令分别启动 **Jaeger**（把容器内的 `4317` 映射到宿主机 `14317` 避免和 Collector 冲突，Web UI 映射 `16686`）和 **OTel Collector Contrib**：

```sh 本地启动 Jaeger 与 OTel Collector
# 1. 启动 Jaeger 全家桶（UI 在 http://127.0.0.1:16686，OTLP gRPC 端口映射为 14317）
docker run -d --name gt-jaeger \
  -p 127.0.0.1:16686:16686 \
  -p 127.0.0.1:14317:4317 \
  jaegertracing/all-in-one:1.60

# 2. 挂载 collector.yaml 启动 Collector（注意使用 --network host 或同网桥访问 14317）
docker run -d --name gt-otelcol \
  -p 127.0.0.1:4317:4317 -p 127.0.0.1:4318:4318 \
  -v "$(pwd)/collector.yaml:/etc/otelcol-contrib/config.yaml:ro" \
  otel/opentelemetry-collector-contrib:0.109.0
```

## 用 `debug` 与 `otlp/backend` 验证链路

在 `collector.yaml` 中先定义组件（`receivers` / `processors` / `exporters`），再在 `service.pipelines.traces` 中把它们连接起来。注意标准 OTLP gRPC 导出器名称为 **`otlp`**（可加别名如 `otlp/backend`，不要写成某些旧教程中的 `otlp_grpc`）：

```yaml collector.yaml
receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 0.0.0.0:4317
      http:
        endpoint: 0.0.0.0:4318

processors:
  batch:
    timeout: 2s

exporters:
  debug:
    verbosity: detailed
  otlp/backend:
    # 若 Collector 在 Docker Desktop 中运行，连接宿主机映射端口可使用 host.docker.internal:14317
    # 若两容器在同一 Compose 网络，直接填 jaeger:4317
    endpoint: host.docker.internal:14317
    tls:
      insecure: true

service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [batch]
      exporters: [debug, otlp/backend]
```

同时挂载 `debug` 与 `otlp/backend` 的好处是能把“应用上报问题”与“后端存储/查询问题”清晰拆开：先用 `docker logs -f gt-otelcol` 确认 Span 确实进入了 Collector，再去 `http://127.0.0.1:16686` 检索同一 `trace_id`。

## 链路中断时按段检查

1. **应用 → Collector**：核查 Go SDK 端点（`127.0.0.1:4317`）、采样率设置以及进程退出前是否调用了 `Shutdown`。
2. **Collector 内部**：组件只在顶层声明却没有写进 `service.pipelines.traces` 时，数据**不会**流经该组件。
3. **Collector → 后端**：若 `debug` 日志有输出而 Jaeger UI 里查不到，检查 `otlp/backend` 的 `endpoint` 地址是否连通（注意不要填成 Collector 自己的 `4317` 造成死循环）。

## 容易忽略的细节

- `debug` 导出器的 `verbosity: detailed` 会把所有属性与 Span 细节打进标准输出，仅适合本地排障使用，生产环境应切换为精简模式或关闭 `debug`。
- Docker 容器内绑定端口需写 `0.0.0.0:4317` 才能接受宿主机转发过来的流量；若写成 `127.0.0.1:4317`，容器外部的 Go 进程将无法连通。

## 官方参考

- [OpenTelemetry · Collector 快速入门](https://opentelemetry.io/docs/collector/quick-start/)
- [OpenTelemetry · Collector 配置规范](https://opentelemetry.io/docs/collector/configuration/)
