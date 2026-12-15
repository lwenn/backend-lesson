---
id: keepalive
title: Transport 与连接复用
summary: 订单服务调用场次服务，每次都出现新的 TCP 握手。
---

## 连接池属于 Transport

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

## 独立练习

比较两次打印的对端端口。将 Transport 替换为禁用复用的实例，观察变化。MaxIdleConnsPerHost 是否限制所有活动请求？

## 参考解答

默认本地 HTTP/1.1 实验一般得到相同端口。该参数限制每个目标保留的空闲连接，限制拨号中、活动及空闲连接总数要看 MaxConnsPerHost，多路复用时仍需单独限制并发请求。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/net/http#Transport)
