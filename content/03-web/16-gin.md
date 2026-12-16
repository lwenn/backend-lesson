---
id: '1.5'
title: 搭建 GoTicket API 骨架
isMilestone: true
milestoneBadge: 实战 M1
summary: 把 HTTP 超时配置、分层和路由组织在一起，搭建第一个可扩展的 GoTicket API。
---

## 准备与目标

1. **分层解耦**：严格建立 `Handler → Service → Repository` 目录与接口依赖注入，Service 层严禁引入 `*gin.Context`。
2. **统一响应体与业务错误码**：封装统一的 JSON 响应结构（`code`、`message`、`data`、`request_id`）。
3. **生产级 HTTP Server**：显式配置 `ReadHeaderTimeout`、`ReadTimeout`、`WriteTimeout` 与 `IdleTimeout`，并暴露 `GET /healthz` 健康检查接口。

先保证只有健康检查的最小服务能启动。再从一个只读场次接口开始，把解析 ID 的代码放在 Handler，查询规则放进 Service，临时用内存实现 Repository。完成后将仓储替换为数据库实现，保留相同的业务和处理器测试。这样遇到问题能分清是启动、HTTP 绑定还是数据访问出错。

## Gin 路由与服务端超时

在项目根目录执行 `go get github.com/gin-gonic/gin`，替换入门版 main.go。执行 `go mod tidy` 和 `go run ./cmd/api`。示例只实现健康检查，业务路由与依赖注入由你补全。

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

func main() {
	r := gin.New()
	r.Use(gin.Recovery())

	r.GET("/healthz", func(c *gin.Context) {
		c.JSON(http.StatusOK, APIResponse{Code: "OK", Message: "healthy"})
	})

	// 示例 HTTP Server 配置：防止慢连接耗尽资源
	srv := &http.Server{
		Addr:              ":8080",
		Handler:           r,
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

Gin 路由器能作为 http.Handler 交给标准库 Server。一个负责找到处理函数，另一个负责监听、连接期限和关闭。先用 curl 检查正常路径，再请求未注册的路径。若能收到 404，说明监听和路由分派已经工作，下一步检查方法、分组前缀和路径注册。把构建路由的部分提取为函数，方便后面用 httptest 回归。

## 验收清单

- [ ] 完成 internal/handler、service、repository 分层结构，Service 层零依赖 gin.Context <!-- id:c1_5_1 -->
- [ ] 使用自定义 http.Server 显式配置读写与空闲超时，未直接调用 r.Run() <!-- id:c1_5_2 -->
- [ ] 执行 curl -i http://127.0.0.1:8080/healthz 返回 200 OK 与规范 JSON 响应体 <!-- id:c1_5_3 -->

## 官方参考

- [Go · net/http](https://pkg.go.dev/net/http)
