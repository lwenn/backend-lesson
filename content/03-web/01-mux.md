---
id: mux
title: 从 ServeMux 到请求生命周期
summary: 一个 HTTP URL 是怎样穿过路由器，最终找到对应业务函数的？看懂 Handler 接口与 httptest。
---

## Handler 接口与 HandlerFunc 适配器本质

一个 HTTP 服务进程只在启动时创建一次路由表，却会并发地为成千上万个请求同时调用它（`net/http` 为每个连接启动独立 Goroutine）。正因如此，**绝不能把当前用户 ID 或请求临时状态保存在处理器结构体的字段里**，所有请求级数据只能放在局部变量或 `r.Context()` 中。

初学者常疑惑 `mux.Handle` 和 `mux.HandleFunc` 有什么区别，其实背后的设计非常精巧：
- **`http.Handler` 接口**：全标准库最核心的抽象，只有一个方法 `ServeHTTP(w ResponseWriter, r *Request)`。只要实现这个方法，无论是路由器 `ServeMux`、中间件还是业务控制器，在 Go 眼里都是同一个类型的组件；
- **`http.HandlerFunc` 适配器**：定义为 `type HandlerFunc func(ResponseWriter, *Request)`，它是一个**实现了 `ServeHTTP` 方法的函数类型**——在其 `ServeHTTP` 内部直接执行 `f(w, r)`。因此 `mux.HandleFunc(pattern, fn)` 本质只是把普通函数强制类型转换为 `http.HandlerFunc(fn)`，再转交给 `mux.Handle(...)` 注册，让普通函数也能无缝融入 `http.Handler` 中间件生态。

```text 单次 HTTP 请求在 Go 服务端的生命周期
TCP 连接进入 Accept ──▶ 解析请求行与 Header ──▶ 路由器 ServeMux.ServeHTTP()
  ──▶ 按方法与路径匹配 (无路由返回 404，路径对但方法错返回 405)
  ──▶ 调用对应 HandlerFunc(w, r) ──▶ 首次 Write 写入响应头 (未设状态码则默认 200)
  ──▶ Handler 返回，r.Context() 自动取消
```

## Go 1.22+ ServeMux 优先级与根路径陷阱

从 **Go 1.22 起**，标准 `ServeMux` 支持在注册模式里直接写 HTTP 方法与路径参数（如 `"GET /events/{id}"`），它的匹配遵循三条严格规则：

| 模式示例 | 匹配含义 | 优先级与常见坑 |
| --- | --- | --- |
| `"GET /events/stats"` | 精确匹配 GET 方法和固定路径 | **最高**：静态具体段优先于通配符 `{id}` |
| `"GET /events/{id}"` | 匹配两段路径，`r.PathValue("id")` 取值 | 中等：只匹配单段，不匹配 `/events/42/seats` |
| `"GET /{$}"` | **仅精确匹配根路径 `/`** | 必须加 `{$}`，否则 `"GET /"` 会变成兜底前缀！ |
| `"/files/{path...}"` | 多段通配符，匹配后续所有子路径 | 最低：若省略方法则匹配所有 HTTP 方法 |

需要特别警惕两个特性：
1. **不要直接写 `"GET /"` 当首页路由**：在 `ServeMux` 里，以 `/` 结尾的模式（如 `"/"`）代表**前缀兜底匹配（Catch-all）**，会接住全站所有未命中的路径把 404 全部吞成 200；只匹配根路径本身必须写成 **`"GET /{$}"`**。
2. **歧义冲突会在启动时直接 `panic`**：如果两条规则互不包含谁更具体（例如同时注册 `"GET /events/{id}/info"` 和 `"GET /events/hot/{tab}"`，面对 `/events/hot/info` 无法分出胜负），`ServeMux` 会在注册阶段直接 `panic`，把路由歧义彻底消灭在服务启动前。

## ResponseWriter 的三步不可逆顺序

在 Handler 里往 `http.ResponseWriter` 写数据时，底层会直接把字节流推向网络缓冲区，因此必须严格遵守三步顺序：
1. **先设置响应头**：`w.Header().Set("Content-Type", "application/json; charset=utf-8")`；
2. **再写状态码**：`w.WriteHeader(http.StatusCreated)`（每个请求只生效一次，调用瞬间所有 Header 就随状态行冻结发出）；
3. **最后写响应体**：`w.Write(body)`（如果之前没调过 `WriteHeader`，首次 `Write` 会自动隐式补写 `200 OK`）。

一旦已经调用了 `Write` 或 `WriteHeader`，之后再修改 `w.Header()` **完全无效**，再次调用 `WriteHeader` 还会在控制台打印 `http: superfluous response.WriteHeader call` 警告。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。这里使用标准库 `net/http/httptest` 的 `NewRecorder()` 充当内存里的“假响应写入器”，无需监听真实端口就能完整走一遍路由分派与状态码响应：

```go main.go
package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
)

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "home")
	})
	mux.HandleFunc("GET /events/stats", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "stats")
	})
	mux.HandleFunc("GET /events/{id}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		fmt.Fprint(w, r.PathValue("id"))
	})

	for _, tc := range []struct{ method, path string }{
		{"GET", "/"},
		{"GET", "/events/stats"},
		{"GET", "/events/42"},
		{"POST", "/events/42"},
		{"GET", "/shows/42"},
	} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(tc.method, tc.path, nil))
		fmt.Printf("%s %-14s -> %d %q\n", tc.method, tc.path, w.Code, w.Body.String())
	}
}
```

运行后依次输出 `200 "home"`、`200 "stats"`、`200 "42"`、`405`（路径匹配上了但只允许 GET，不允许 POST，且响应头会自动附带 `Allow: GET, HEAD`）、`404`（因为用了 `{$}`，`/shows/42` 不会被 `/` 兜底吞掉）。`httptest` 跳过了真实 TCP 握手，但经过了完全一致的路由树分派逻辑。

## 独立练习

1. 如果把请求路径改成 `GET /events/42/orders`，上面只有 `GET /events/{id}` 的路由器会返回 405 还是 404？另外，`r.PathValue("id")` 取出的值一定是正整数吗？
2. 如果把代码里的 `"GET /{$}"` 改成 `"GET /"`，再请求 `GET /shows/42` 会变成什么状态码？为什么？

## 参考解答

1. 会返回 **`404`**，因为 `GET /events/{id}` 只匹配两段路径，额外多出 `/orders` 段没有匹配模式（也没有注册其他方法）。`r.PathValue("id")` 取出的永远是原始字符串（甚至可能是 `"abc"` 或 `"-1"`），Handler 必须显式转换成整数并校验 `id > 0` 后才能交给业务层。
2. 会变成 **`200 "home"`**！因为不带 `{$}` 的 `"GET /"` 是前缀兜底匹配，所有没找到更具体路由的 GET 请求都会掉进首页处理函数里。

## 官方参考

- [Go · http.ServeMux 路由匹配文档](https://pkg.go.dev/net/http#ServeMux)
- [Go · net/http/httptest 测试工具文档](https://pkg.go.dev/net/http/httptest)
