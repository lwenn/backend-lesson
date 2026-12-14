---
id: '1.1'
title: 网络协议与请求链路
summary: 深入 TCP 三次握手/四次挥手状态机、TIME_WAIT/CLOSE_WAIT 排查，以及 HTTP/1.1 Keep-Alive、HTTP/2 多路复用与 HTTP/3 QUIC 的演进。
---

## TCP 状态机与高并发连接排查

以新建的 HTTPS over TCP 连接为例，客户端通常先解析 DNS，建立 TCP 连接，再协商 TLS，最后发送 HTTP 请求。复用连接会跳过其中一些步骤。Linux 监听端口维护 SYN 队列与 Accept 队列，积压时要区分握手未完成和应用取连接过慢。

| 异常状态 | 产生原因 | 排查与治理手段 |
| --- | --- | --- |
| TIME_WAIT 较多 | 通常由主动关闭端保留一段时间，以处理延迟报文。 | 结合新建连接速率与端口使用判断是否异常，优先检查长连接复用。 |
| 大量 CLOSE_WAIT | 对端已发送 FIN，但本端进程未调用 `Close()` 释放文件描述符（FD 泄漏）。 | 检查 Go 代码中是否漏写 `defer resp.Body.Close()`，导致底层 TCP 连接无法归还连接池。 |

## HTTP/1.1、HTTP/2 与 HTTP/3 (QUIC) 核心差异

HTTP/1.1 通常默认保持连接，流水线响应仍需按序返回。HTTP/2 用二进制帧在同一个 TCP 连接上复用多个流，底层丢包会影响后续数据交付。HTTP/3 在 QUIC 上复用流，避免无关流之间因单个数据缺口相互等待。同一个流内仍有顺序约束。

##  Go HTTP Server 与 Client 连接池配置

Go 标准库 `http.ListenAndServe` 默认没有超时限制，极易遭受慢速攻击（Slowloris）导致协程与 FD 耗尽；`http.DefaultClient` 同样无超时且默认单 Host 最大空闲连接仅 2 个。生产环境必须显式配置超时与连接池。

```go internal/server/http.go
package server

import (
	"net"
	"net/http"
	"time"
)

// NewHTTPServer 示例服务端配置：防止慢连接耗尽资源
func NewHTTPServer(addr string, handler http.Handler) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,  // 防止慢速 Header 攻击
		ReadTimeout:       15 * time.Second, // 完整读取请求体超时
		WriteTimeout:      30 * time.Second, // 写入响应超时
		IdleTimeout:       60 * time.Second, // Keep-Alive 空闲连接超时
		MaxHeaderBytes:    1 << 20,          // 限制 Header 最大 1MB
	}
}

// NewHTTPClient 示例下游调用客户端：全局单例复用 TCP 连接池
func NewHTTPClient() *http.Client {
	transport := &http.Transport{
		DialContext: (&net.Dialer{
			Timeout:   3 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		MaxIdleConns:        200,              // 全局最大空闲连接
		MaxIdleConnsPerHost: 50,               // 单 Host 最大空闲连接（默认仅 2，高并发必调大）
		IdleConnTimeout:     90 * time.Second, // 空闲连接存活时间
		ForceAttemptHTTP2:   true,             // 优先协商 HTTP/2
	}
	return &http.Client{
		Transport: transport,
		Timeout:   10 * time.Second, // 单次请求总超时
	}
}
```

## 容易忽略的细节

- 收到响应后关闭 `resp.Body`。对于大小可控的 HTTP/1.x 响应，读完再关闭更有利于连接复用。对不受信任的大响应应限制读取量。
- 连接池由 Transport 管理。复用 Client 和 Transport，并为流式请求单独评估超时。

## 官方参考

- [Go · net/http](https://pkg.go.dev/net/http)
