---
id: '1.5'
title: 搭建 GoTicket API 骨架
isMilestone: true
milestoneBadge: 实战 M1
summary: 把 Gin 路由、结构化日志中间件、三层目录、统一 JSON 响应与 HTTP 超时配置组合成第一个可扩展的 GoTicket API。
---

## 准备与目标

1. **分层解耦**：在你的 `goticket` 工程建立 `internal/handler`、`internal/service`、`internal/repository` 目录并用构造函数装配，**Service 层严禁引入 `*gin.Context`**。
2. **统一响应体与业务错误码**：封装统一的 `APIResponse`（`code`、`message`、`data`、`request_id`）及错误映射逻辑。
3. **生产级 HTTP Server**：将路由器作为 `Handler` 交给标准库 `&http.Server{}`，显式配置 `ReadHeaderTimeout`、`ReadTimeout`、`WriteTimeout` 与 `IdleTimeout`，并暴露 `GET /healthz`。

建议先让只包含 `/healthz` 和结构化请求日志中间件的骨架启动并测通，再从只读的 `GET /api/v1/events/:id` 接口开始，用内存切片暂代仓储实现三层串联（到模块 4 再无缝替换成 PostgreSQL 实现）。

## Gin 路由与服务端超时

在你的 `goticket` 项目根目录确认已执行 `go get github.com/gin-gonic/gin && go mod tidy`，用下方代码建立可测试的 `newRouter` 与带超时保护的启动入口，再执行 `go run ./cmd/api`：

```go cmd/api/main.go
package main

import (
	"log/slog"
	"net/http"
	"os"
	"time"

	"github.com/gin-gonic/gin"
)

type APIResponse struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	Data      any    `json:"data,omitempty"`
	RequestID string `json:"request_id,omitempty"`
}

func newRouter(logger *slog.Logger) http.Handler {
	r := gin.New()
	r.Use(gin.Recovery())
	r.Use(func(c *gin.Context) {
		start := time.Now()
		c.Next()
		route := c.FullPath()
		if route == "" {
			route = "UNMATCHED"
		}
		logger.Info("http_request",
			"route", route,
			"status", c.Writer.Status(),
			"latency_ms", time.Since(start).Milliseconds(),
		)
	})

	r.GET("/healthz", func(c *gin.Context) {
		c.JSON(http.StatusOK, APIResponse{Code: "OK", Message: "healthy"})
	})
	return r
}

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))

	// 使用自定义 http.Server 显式限制各阶段超时，防止慢连接耗尽资源
	srv := &http.Server{
		Addr:              "127.0.0.1:8080",
		Handler:           newRouter(logger),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	slog.Info("goticket api listening", "addr", srv.Addr)
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		slog.Error("server exit", "err", err)
		os.Exit(1)
	}
}
```

把构建路由抽成独立的 `newRouter` 函数后，既方便本地 `cmd/api` 启动，也能在测试文件里直接传给 `httptest.NewRecorder()` 做接口回归。启动后用 `curl -i http://127.0.0.1:8080/healthz` 验证 200 JSON 响应，再请求一个未注册路径验证 404 和结构化日志输出。

## 验收清单

- [ ] 完成 internal/handler、service、repository 分层结构，Service 层零依赖 gin.Context <!-- id:c1_5_1 -->
- [ ] 使用自定义 http.Server 显式配置读写与空闲超时，未直接调用 r.Run() <!-- id:c1_5_2 -->
- [ ] 执行 curl -i http://127.0.0.1:8080/healthz 返回 200 OK 与规范 JSON 响应体 <!-- id:c1_5_3 -->

## 官方参考

- [Gin · 官方核心文档](https://gin-gonic.com/en/docs/)
- [Go · http.Server 超时配置文档](https://pkg.go.dev/net/http#Server)
