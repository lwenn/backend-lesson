---
name: Echo
category: Web 与工程化
level: 选修
summary: 将处理器返回的错误集中映射到 HTTP 响应。
repo: https://github.com/labstack/echo
docs: https://pkg.go.dev/github.com/labstack/echo/v4
related:
- responses
- gin-router
---

## 在 GoTicket 中的职责

以下使用 v4 接口。处理器可以返回 error，由统一 HTTPErrorHandler 记录并转换错误。先明确哪一层写响应，避免既写出内容又尝试更改状态。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/labstack/echo/v4
go doc github.com/labstack/echo/v4
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"github.com/labstack/echo/v4"
	"net/http/httptest"
)

func main() {
	e := echo.New()
	e.GET("/events/:id", func(c echo.Context) error { return c.String(200, c.Param("id")) })
	w := httptest.NewRecorder()
	e.ServeHTTP(w, httptest.NewRequest("GET", "/events/9", nil))
	fmt.Println(w.Body.String())
}
```

处理器从路径读出字符串 9，`c.String` 写入响应并返回写入时的错误。可把处理器的返回语句换成 `return echo.NewHTTPError(404, "event missing")`，同时打印 w.Code。你会看到框架接手错误并生成 404 响应。在交给统一错误处理函数之前，应避免先写出成功状态。

## 选型与排错

把路径改为空 ID，应由路由返回 404。选型时对比 Gin 的显式写回与 Echo 的错误返回习惯。跨大版本升级先检查 handler 签名与中间件接口。
