---
id: proxy-budget
title: 反向代理超时与流式响应
summary: 订单受理正常，SSE 通知却每隔一分钟批量到达。
---

## 区分代理缓冲与业务等待

在反向代理链路中，Nginx 默认开启响应缓冲（`proxy_buffering on`）和压缩（如开启 `gzip`）：它会先攒够一块响应字节再刷给客户端，这能保护慢客户端不长期占着 Go 后端连接，但对 **SSE（Server-Sent Events）** 实时推送却是灾难——事件明明已经从 Go 服务 `Flush()` 发出，客户端却一直收不到，直到缓冲区攒满或超时关闭才一次性收到一大批。

```text Client <-> Nginx <-> Go API 超时与缓冲链路
  [ Client ] <─── 网络读取 ─── [ Nginx 缓冲 / gzip ] <─── proxy_read_timeout ─── [ Go API ]
                                  ▲                                               ▲
                        proxy_buffering off;                           http.Server.WriteTimeout
                        gzip off;                                      与业务 SSE 心跳间隔协同
                        或后端返回 X-Accel-Buffering: no
```

排查时分别记录三个时刻：Go 业务产生事件的时刻、Go 调用 `Flusher.Flush()` 刷出的时刻、客户端 `curl -N` 收到整条事件的时刻。若前两者接近而客户端严重延迟，问题几乎都在代理缓冲或响应压缩；若应用本身很久才产生事件，关掉代理缓冲也不会加快它。

## 动手验证

为 SSE 路由单独配置关闭缓冲与压缩，并设置合理的读取空闲超时；也可以让 Go 服务端直接返回响应头 `X-Accel-Buffering: no`，在不改动 Nginx 全局开关的前提下按响应关闭代理缓冲：

```nginx 针对 SSE 路由关闭缓冲与压缩
location /events {
    proxy_pass http://goticket_api;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host $host;

    proxy_buffering off;   # 禁止 Nginx 攒批缓冲响应体
    gzip off;              # 禁止 gzip 压缩块缓冲，确保每条事件立刻刷出
    proxy_read_timeout 45s;
}
```

配置完成后，用 `curl -N`（禁用 curl 自身输出缓冲）分别直连上游 `:8080` 和经过 Nginx 代理观察事件到达间隔。

## 容易忽略的细节：与 Go `WriteTimeout` 协同

- **`proxy_read_timeout 45s`** 衡量的不是整条连接的总存活时间，而是**连续两次从上游读到字节之间的最大空闲时间**。如果 45 秒内没有任何订单事件到达，Nginx 会主动断开上游连接；解法是后端每隔 15~20 秒发送一条 SSE 注释心跳（`: keepalive\n\n`）并 `Flush()`。
- **Go 服务端 `http.Server.WriteTimeout` 协同**：如果在 Go 入口给全局 `http.Server` 配了 `WriteTimeout: 10s`，对于长连接 SSE 响应，即使有心跳或 Nginx 允许 45 秒空闲，标准库的 `WriteTimeout` 仍可能在首次写开始 10 秒后强制掐断连接。对于流式接口，应在 Handler 中通过 `http.NewResponseController(w).SetWriteDeadline(time.Now().Add(30 * time.Second))` 随每次心跳续期写超时，或为流式端口单独配置超时预算。

## 独立练习

在测试环境分别直连上游和经过 Nginx 执行 `curl -N http://127.0.0.1/events`，比较每条事件的发送与到达时刻。如果业务上 45 秒内可能没有任何新订单，如何维持长连接不被断掉？

## 参考解答

由 Go 服务端每隔短于 `proxy_read_timeout` 的周期（如 15 秒）向 SSE 流写入注释心跳 `: ping\n\n` 并调用 `Flush()`，同时通过 `ResponseController` 刷新写超时；并在 Go 响应头加 `X-Accel-Buffering: no` 配合 Nginx `proxy_buffering off;` 与 `gzip off;`。客户端仍需监听重连与 `Last-Event-ID`，不能把心跳当成消息不丢保证。

## 官方参考

- [Nginx · proxy_buffering 与代理缓冲控制](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering)
- [Nginx · proxy_read_timeout 超时说明](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout)
- [Go · http.ResponseController 写超时控制](https://pkg.go.dev/net/http#ResponseController)
