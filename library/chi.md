---
name: Chi
category: Web 与工程化
level: 选修
summary: 以标准 http.Handler 组合路由与子路由。
repo: https://github.com/go-chi/chi
docs: https://pkg.go.dev/github.com/go-chi/chi/v5
related:
- mux
- middleware
---

## 在 GoTicket 中的职责

给订单管理单独挂载权限中间件，把路由依赖限制在 HTTP 层。路径参数保存在请求上下文，业务逻辑仍接收显式的整数 ID。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/go-chi/chi/v5
go doc github.com/go-chi/chi/v5
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"github.com/go-chi/chi/v5"
	"net/http"
	"net/http/httptest"
)

func main() {
	r := chi.NewRouter()
	r.Get("/orders/{id}", func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, chi.URLParam(r, "id")) })
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest("GET", "/orders/7", nil))
	fmt.Println(w.Body.String())
}
```

这段测试直接把请求交给路由器，结果写到内存里的 Recorder，无需监听端口。路由匹配后把路径中的 7 保存到请求上下文，`URLParam` 再按名字取出它。试着把取值时的 id 改为 orderID，响应体会变空。打印 `w.Code` 就能把参数取错和路径未匹配区分开。

## 选型与排错

需要嵌套分组和标准中间件时选 Chi。直接调用函数若读不到参数，检查测试是否经过路由。Go 1.22 起简单参数路由也可以直接用标准库。
