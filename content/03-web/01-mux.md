---
id: mux
title: 从 ServeMux 到请求生命周期
summary: 一个 URL 如何走到对应的业务函数？
---

## 按方法和路径匹配

一个服务进程只需创建一次路由表，却会为大量请求重复调用它。监听器先接受连接，HTTP 服务解析方法、路径和头部，构造本次请求的 Request。路由器也实现了 Handler 接口，它的 ServeHTTP 负责把这次调用分派给匹配的函数。不同请求可能同时执行，因此不要把当前用户保存在共享的处理器字段里。

Go 1.22 起标准路由支持方法和通配符。Server 解析请求，调用 Handler，处理器返回后请求 Context 会取消。响应一旦写出就不能再换状态码。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
)

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /events/{id}", func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, r.PathValue("id")) })
	for _, method := range []string{"GET", "POST"} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(method, "/events/42", nil))
		fmt.Println(w.Code, w.Body.String())
	}
}
```

在示例里 GET 匹配模式并提取字符串 42，POST 的路径虽然相同，方法却不匹配，因此得到 405。把路径改成 /shows/42 会得到 404。httptest 跳过真实网络但经过同一路由表，适合验证分派规则。若请求根本连不上端口，还要另做监听和连接测试。

## 独立练习

预测两个状态码。再把路径改成 /events/42/orders，返回结果有什么区别？

## 参考解答

GET 返回 200 和 42，原路径方法不匹配返回 405，额外路径段没有匹配项返回 404。还要独立确认 42 是合法业务编号。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/net/http#ServeMux)
