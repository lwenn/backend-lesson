---
name: Jaeger
category: 测试与可观测性
level: 进阶
summary: 存储和查询跨进程的调用链。
repo: https://github.com/jaegertracing/jaeger
docs: https://www.jaegertracing.io/docs/latest/
related:
- otel
- trace-async
- obs-lab
---

## 在 GoTicket 中的职责

在本地按官方 Getting Started 启动 Jaeger，使用 OTLP 接收 Go 服务跨度。设置可区分的 service.name 并传递 W3C 上下文，按一次下单的 Trace ID 查看父子关系。

## 最小实验

```sh
# 默认本地 Jaeger 查询界面
curl -fsS -o /dev/null -w '%{http_code}\\n' http://127.0.0.1:16686/
```

200 只表明查询页面能够打开。接着向已接入追踪的本地服务发送一次会被采样的请求，等导出批次送达后，用日志中的 Trace ID 搜索。假设整个请求用时 300 毫秒，查库跨度只有 20 毫秒，就继续检查查库之前的连接池等待与之后的远程调用。

## 选型与排错

若 API 与 Worker 各自成链，检查消息头注入和提取。异步等待需要单独量排队时间，不能简单相加所有并行跨度。
