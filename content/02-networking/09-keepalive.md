---
id: keepalive
title: Transport 与连接复用
summary: 订单服务调用场次服务，每次都出现新的 TCP 握手。
---

## 连接池属于 Transport

调用方收到响应头时，响应体可能还在网络上传输。HTTP/1.1 会按 Content-Length、分块结束标记等规则确定本次响应的边界。只有边界清楚，连接才有机会安全地承载下一次请求。提前放弃读取时，让客户端关闭这条连接通常比继续消耗大量带宽更合适。

Go 的 Client 负责重定向和整体超时等策略，Transport 负责选连接、拨号和维护空闲池。两个 Client 若共用同一个 Transport，也能共用其中的空闲连接。

共享 Client 和 Transport，让请求按目标复用连接。HTTP/1.x 下在响应有界时读到 EOF 并关闭 Body，才能给 Transport 复用机会。上游返回体过大时优先限制读取量，即使放弃复用。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
)

func main() {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, r.RemoteAddr) }))
	defer s.Close()
	c := s.Client()
	for i := 0; i < 2; i++ {
		res, e := c.Get(s.URL)
		if e != nil {
			panic(e)
		}
		b, e := io.ReadAll(res.Body)
		res.Body.Close()
		fmt.Println(string(b), e)
	}
}
```

程序让测试服务把调用方的地址和端口写回响应。正常情况下两行地址相同，错误均为 nil。尝试在第一次关闭响应体后执行 `c.CloseIdleConnections()`，再观察第二次的端口变化。要逐次确认是否复用，可在请求上注册 httptrace.GotConn，查看 Reused 和 WasIdle。

## 独立练习

比较两次打印的对端端口。将 Transport 替换为禁用复用的实例，观察变化。MaxIdleConnsPerHost 是否限制所有活动请求？

## 参考解答

默认本地 HTTP/1.1 实验一般得到相同端口。该参数限制每个目标保留的空闲连接，限制拨号中、活动及空闲连接总数要看 MaxConnsPerHost，多路复用时仍需单独限制并发请求。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/net/http#Transport)
