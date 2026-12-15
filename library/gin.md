---
name: Gin
category: Web 与工程化
level: 必修
summary: 处理 HTTP 路由、参数绑定和中间件链。
repo: https://github.com/gin-gonic/gin
docs: https://pkg.go.dev/github.com/gin-gonic/gin
related:
- gin-router
- middleware
- '1.5'
---

## 在 GoTicket 中的职责

网关收到 /events/42 后，Engine 查找方法对应的路由树，将路径参数写入本次请求的 Context。处理器只做协议转换，把 Request.Context() 和场次号传给服务。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/gin-gonic/gin
go doc github.com/gin-gonic/gin
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"github.com/gin-gonic/gin"
	"net/http/httptest"
)

func main() {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/events/:id", func(c *gin.Context) { c.JSON(200, gin.H{"id": c.Param("id")}) })
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest("GET", "/events/42", nil))
	fmt.Println(w.Code, w.Body.String())
}
```

## 选型与排错

应看到 200 和字符串 ID。简单路由可用标准 ServeMux，已有大量绑定与中间件时 Gin 便利。若出现重复响应头，检查拒绝分支在 Abort 后是否立即 return。
