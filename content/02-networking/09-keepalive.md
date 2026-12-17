---
id: keepalive
title: HTTP/1.1 报文、持久连接与 Transport 连接池
summary: 先看懂原始 HTTP/1.1 请求与响应报文边界，再彻底搞清 Keep-Alive 复用规则、Go http.Transport 参数与 Body 泄漏陷阱。
---

## 看懂 HTTP/1.1 报文结构与响应边界

TLS 加密通道打通后，双方就可以在里面收发应用层协议 **HTTP/1.1** 了。本质上它是一段人类可读的纯文本结构（Header 与 Body 之间用**一个空行 `\r\n`** 分隔）：

```http HTTP/1.1 原始请求与响应报文对比
# 客户端发送请求:
GET /api/v1/orders/42 HTTP/1.1      <-- 请求行: 方法 + 路径 + 协议版本
Host: tickets.example               <-- 必选头: 同一台服务器托管多域名时靠它区分站点
Accept: application/json
Connection: keep-alive              <-- HTTP/1.1 默认开启持久连接，用完不拆 TCP！
                                    <-- 空行标志 Header 结束 (GET 通常无正文)

# 服务端返回响应:
HTTP/1.1 200 OK                     <-- 状态行: 协议版本 + 状态码 + 原因短语
Content-Type: application/json
Content-Length: 28                  <-- 明确正文字节数！客户端收够 28 字节即知本轮结束

{"id":42,"status":"PENDING"}
```

如果服务端生成的是动态流、一开始不知道总长度，则改用 `Transfer-Encoding: chunked`（分块传输，每块前写十六进制长度，最后以 `0\r\n\r\n` 结束）。**正是有了 `Content-Length` 或 `chunked` 边界，客户端才知道“这一轮响应结束了、下面可以放心在同一条连接上发下一个请求”**，不用像 HTTP/1.0 那样每次请求都暴力关闭 TCP。

## Go http.Client 与 Transport 连接池生产配置

在 Go 标准库里，`http.Client` 只负责整体超时与重定向，**真正管理拨号和 TCP 空闲连接池的是 `http.Transport`**。初学者在 Go 里最常踩的三个连接池大坑：
1. **每次请求都 `new(http.Client)` 附带新 `Transport`**：连接池根本用不起来，每次都重新 TCP + TLS 握手，不仅延迟暴增，还会把本机端口打满 `TIME_WAIT`；**必须进程级复用单例 `Client` / `Transport`**。
2. **忽略 `MaxIdleConnsPerHost` 默认只有 `2`**：标准库 `http.DefaultTransport` 全局允许 100 条空闲连接，但**对单个目标域名默认只留 2 条**！假设订单服务以 200 并发调用场次服务，一轮结束只留下 2 条，剩下的 198 条直接关闭，下一毫秒又全部重建握手！
3. **不读完 `resp.Body` 就 `Close()`**：HTTP/1.1 下如果没把响应体读到 `EOF` 就关掉，Go 无法确认这条连接上有没有残余数据，只能把整条 TCP 连接报废重连。

```go internal/client/http.go · 生产级下游调用客户端配置
func NewDownstreamClient() *http.Client {
	tr := &http.Transport{
		DialContext: (&net.Dialer{
			Timeout:   3 * time.Second,  // TCP 建连超时
			KeepAlive: 30 * time.Second, // 操作系统 TCP 层保活探测间隔（不是 HTTP 连接池！）
		}).DialContext,
		MaxIdleConns:          200,              // 全局最多保留 200 条空闲连接
		MaxIdleConnsPerHost:   50,               // 针对单个上游域名最多保留 50 条空闲连接（必调！）
		MaxConnsPerHost:       100,              // 限制对单个上游的总连接上限（在途+拨号+空闲）
		IdleConnTimeout:       90 * time.Second, // 空闲连接多久没用就回收关闭
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: 5 * time.Second,
		ForceAttemptHTTP2:     true,
	}
	return &http.Client{
		Transport: tr,
		Timeout:   10 * time.Second, // 单次请求总超时（含读取 Body）
	}
}
```

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。本实验通过 `httptest` 返回调用方的 `r.RemoteAddr`（IP:本地临时端口），清晰对照**读完 Body 复用同一端口** vs **跳过读取直接 Close 导致每次重连换端口**：

```go main.go
package main

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
)

func main() {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, r.RemoteAddr)
	}))
	defer s.Close()

	client := s.Client()

	fmt.Println("=== 1. 读完 Body 再 Close（连接放回池，端口相同）===")
	for i := 0; i < 2; i++ {
		res, err := client.Get(s.URL)
		if err != nil {
			panic(err)
		}
		b, _ := io.ReadAll(res.Body)
		_ = res.Body.Close()
		fmt.Printf("req %d remoteAddr=%s\n", i+1, string(b))
	}

	fmt.Println("=== 2. 未读 Body 直接 Close（连接作废，端口改变）===")
	for i := 0; i < 2; i++ {
		res, _ := client.Get(s.URL)
		_ = res.Body.Close() // 没读到 EOF，Transport 直接关掉这条 TCP 连接
	}
	res, _ := client.Get(s.URL)
	b, _ := io.ReadAll(res.Body)
	_ = res.Body.Close()
	fmt.Println("after unconsumed close remoteAddr=", string(b))
}
```

运行后第一组两次打印的端口号完全一致；第二组最后一次会看到一个全新的随机端口。遇到不信任的超大响应体时，先用 `io.LimitReader(res.Body, 1<<20)` 限读并 `Close()`，宁可放弃复用也不要耗尽内存。

## 独立练习

1. 如果把 `MaxIdleConnsPerHost` 设为 `50`，当瞬间有 `80` 个并发 HTTP/1.1 请求打向同一个下游服务时，第 51 到第 80 个请求会排队还是报错？为什么？
2. 调整 `net.Dialer.KeepAlive` 参数，能解决“每次请求新建 `http.Transport` 导致连接无法复用”的问题吗？

## 参考解答

1. 既不会排队也不会报错（除非同时设了 `MaxConnsPerHost: 50`）。`MaxIdleConnsPerHost` 只控制**空闲状态**下最多留几条连接，并发瞬间照样会拨号建满 80 条连接，请求结束后只留 50 条在池里、关掉多余 30 条。若要限制总并发连接数需设置 `MaxConnsPerHost`。
2. 不能。`Dialer.KeepAlive` 是操作系统 TCP 层的死连接保活探测包（防止长时间空闲被防火墙掐断），而 HTTP 连接池完全由 `http.Transport` 实例自己维护；每次重建 `Transport` 都会把连接池丢弃，只有把 `http.Client`/`Transport` 提升为全局或长生命周期单例才能复用连接。

## 官方参考

- [Go · http.Transport 连接池字段详解](https://pkg.go.dev/net/http#Transport)
- [RFC 9112 · HTTP/1.1 报文语法与持久连接](https://www.rfc-editor.org/rfc/rfc9112)
