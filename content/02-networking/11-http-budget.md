---
id: http-budget
title: 分阶段超时与全链路请求预算
summary: 系统掌握 Go http.Server 服务端 5 大超时与下游调用分段超时，学会用 Context 绝对期限传递防止级联雪崩。
---

## 为什么必须同时管住服务端和客户端两头

GoTicket 既接收买家的入站请求（服务端），又调用下游库存/支付服务（客户端）。**任何一端漏设超时，都会让慢连接把整个进程的 Goroutine 和文件描述符慢慢耗尽。**

先看清**服务端**与**客户端**各自每个超时参数到底管哪一段（切忌把 `ReadHeaderTimeout` 和 `ReadTimeout` 简单相加，因为后者是从刚读连接开始计时的总时间）：

```text 服务端与客户端分段超时时间轴
[Go 服务端 http.Server]
  |◄─ ReadHeaderTimeout (如 5s: 专防慢速发送 Header 攻击) ─►|
  |◄────────── ReadTimeout (如 15s: 读完整个请求头+正文) ──────►|
                                                                |◄─ WriteTimeout (如 30s: 写回响应) ─►|
                                                                | (空闲复用等下一轮: IdleTimeout = 60s)|

[Go 客户端 http.Client + Context 绝对预算 (总预算 800ms，12:00:00.800 截止)]
  |◄─ Dial 3s ─►|◄─ TLS 5s ─►|◄── 写请求 ──►|◄─ ResponseHeaderTimeout 5s ─►|◄─ 读Body ─►|
  |◄─────────────── http.Client.Timeout / ctx.Deadline (取两者更早者!) ─────────────────►|
  ──▶ 若下游调库存已花 360ms，调下一个价格服务时剩余总预算只剩 440ms，绝不能再重设 800ms！
```

特别注意一个高频冲突：**`http.Server.WriteTimeout` 会粗暴掐断任何耗时超过阈值的响应**——如果某个接口提供 SSE 或大文件流式下载，必须使用 `http.NewResponseController(w).SetWriteDeadline(...)` 单独放宽写期限，或者把流式接口放到独立网关进程。

```go internal/server/timeouts.go · 服务端标准超时模板
func NewHTTPServer(addr string, handler http.Handler) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,  // 防止恶意客户端每秒发 1 字节 Header 占死连接
		ReadTimeout:       15 * time.Second, // 读取完整请求（Header + Body）的上限
		WriteTimeout:      30 * time.Second, // 从读完请求头起算到写完响应的上限
		IdleTimeout:       60 * time.Second, // Keep-Alive 空闲连接保留时长
		MaxHeaderBytes:    1 << 20,          // 限制单次请求头最大 1MB
	}
}
```

## 案例推演：串联调用与重试预算怎么算

设整条下单接口总预算 `800ms`：网关入口耗时 `60ms`，预留构造响应 `40ms`。第一次库存查询花了 `300ms`，此时墙上时间已消耗 `360ms`，真正留给后续流程的只剩 `400ms`：
- 接下来调价格服务（局部上限 `250ms`），传入 `min(250ms, 剩余 400ms) = 250ms`；
- 假设价格服务在 `230ms` 时报错可重试错误，此时还剩 `400 - 230 = 170ms`；
- 如果退避等待 `50ms` 后再重发，只剩 `120ms`（低于平时正常完成所需的 `150ms`），**此刻应果断放弃重试直接降级或失败返回**，避免明知必超时还往下游补发一刀放大雪崩。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。下面使用 `net/http/httptrace` 精确测量一段本地 HTTP 请求在 TCP 建连、首字节等待（TTFB）和总预算控制上的真实毫秒分布：

```go main.go
package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httptrace"
	"time"
)

func main() {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(45 * time.Millisecond) // 模拟服务端处理耗时
		fmt.Fprint(w, "ok")
	}))
	defer srv.Close()

	// 为本次下游调用设定 200ms 绝对总预算
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()

	var start, connStart, wroteReq time.Time
	trace := &httptrace.ClientTrace{
		ConnectStart:         func(_, _ string) { connStart = time.Now() },
		ConnectDone:          func(_, _ string, _ error) { fmt.Println("1. tcp connect:", time.Since(connStart)) },
		WroteRequest:         func(_ httptrace.WroteRequestInfo) { wroteReq = time.Now() },
		GotFirstResponseByte: func() { fmt.Println("2. ttfb (server wait):", time.Since(wroteReq)) },
	}

	req, _ := http.NewRequestWithContext(httptrace.WithClientTrace(ctx, trace), "GET", srv.URL, nil)
	start = time.Now()
	res, err := srv.Client().Do(req)
	if err != nil {
		fmt.Println("call failed:", err)
		return
	}
	_, _ = io.ReadAll(res.Body)
	_ = res.Body.Close()
	fmt.Println("3. total elapsed:", time.Since(start))
}
```

把 `200*time.Millisecond` 改成 `20*time.Millisecond` 再跑一次，观察客户端如何在到达预算红线时准时中止等待、防止慢下游拖垮调用方。

## 独立练习

某下载接口在 `20ms` 内就发回了 `200 OK` 响应头，但随后响应体逐块慢吞吞传输了 `30 秒`。为什么在 `http.Transport` 上仅配置 `ResponseHeaderTimeout: 2 * time.Second` 根本拦不住这种慢连接？应该改用什么组合控制？

## 参考解答

`ResponseHeaderTimeout` 只管“写完请求后等多久收到响应头”，一旦在 20ms 收到响应头，该计时器就停止了，后面的 30 秒耗在读取 Body 上。对常规接口应同时配置 `http.Client.Timeout` 或请求 `context.WithTimeout` 兜住含读取 Body 在内的总耗时（并用 `io.LimitReader` 限制最大字节数）；如果是允许长达数分钟的流式响应，则应改用逐段空闲超时配合取消信号，而非短固定总超时。

## 官方参考

- [Go · http.Server 服务端超时字段说明](https://pkg.go.dev/net/http#Server)
- [Go · net/http/httptrace 分段追踪文档](https://pkg.go.dev/net/http/httptrace)
