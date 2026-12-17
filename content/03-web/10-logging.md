---
id: logging
title: 请求关联与结构化日志
summary: 一次抢票产生十行日志，高并发下全部混在一起，怎样按单次请求或单笔订单重建完整时间线？
---

## 保留三种关联身份与使用 slog

高并发下成千上万个请求的日志同时交织输出，纯文本日志几乎无法检索。工程上使用 Go 标准库 `log/slog` 输出 **JSON 结构化日志**，并牢记三种职责不同的关联字段：

| 关联字段 | 作用范围 | 用途举例 |
| --- | --- | --- |
| `request_id` | 单次 HTTP 请求尝试 | 排查哪一次重试超时、中间件为何提前拒绝 |
| `order_id` | 跨多次尝试与异步出票的订单全生命周期 | 串联下单、Relay 转发、Worker 出票、推送 |
| `trace_id` | 跨进程分布式调用链（第 12 模块展开） | 定位慢在网关、API 还是下游库存服务 |

使用 `slog` 时，通过中间件为每次请求生成（或透传上游的）`request_id` 放进 `context.Context`，下游 Service/Repository 就能直接带着同一个 `request_id` 打日志。**铁律：JWT 原文、密码、完整支付信息等敏感凭据绝不能写入日志。**

## 动手验证

复用已安装 Gin 的目录，将下方完整可运行代码保存为 `main.go` 并执行 `go run main.go`：

```go main.go
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"log/slog"
	"net/http"
	"os"
	"time"

	"github.com/gin-gonic/gin"
)

type ctxKey string

const reqIDKey ctxKey = "request_id"

func withRequestID(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, reqIDKey, id)
}

func requestIDFrom(ctx context.Context) string {
	if v, ok := ctx.Value(reqIDKey).(string); ok {
		return v
	}
	return ""
}

func newID() string {
	var b [8]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	r := gin.New()

	r.Use(func(c *gin.Context) {
		rid := c.GetHeader("X-Request-ID")
		if rid == "" {
			rid = newID()
		}
		c.Header("X-Request-ID", rid)
		c.Request = c.Request.WithContext(withRequestID(c.Request.Context(), rid))

		start := time.Now()
		c.Next()
		logger.Info("http_request",
			"request_id", rid,
			"route", c.FullPath(),
			"status", c.Writer.Status(),
			"latency_ms", time.Since(start).Milliseconds(),
		)
	})

	r.POST("/orders", func(c *gin.Context) {
		// 模拟业务层从 Context 拿到同一 request_id 打业务日志
		logger.Info("order_reserved",
			"request_id", requestIDFrom(c.Request.Context()),
			"order_id", 42,
		)
		c.JSON(http.StatusCreated, gin.H{"order_id": 42})
	})

	_ = r.Run("127.0.0.1:8080")
}
```

另开终端执行 `curl -i -X POST http://127.0.0.1:8080/orders`，控制台会打印两行带有完全相同 `request_id` 的 JSON 日志（`order_reserved` 和 `http_request`），耗时保存为数值字段 `latency_ms`，方便后续日志平台按延迟范围过滤。

## 独立练习

买家网络不好连续重试三次同一个下单请求，最终由于幂等键保护只生成了一张订单。正常情况下你在日志系统里应该查到几个 `request_id` 和几个 `order_id`？应该增加什么日志字段来区分首次创建和幂等重放？

## 参考解答

应查到 **3 个不同的 `request_id`**（代表三次独立 HTTP 尝试）指向**同一个 `order_id`**。建议在下单日志中增加布尔字段 `"replayed": true/false`，分别在真正落库创建和命中幂等表直接回放两个分支记录，便于快速定位超时重放比例；同时切记不要把高基数的 `order_id` 或 `request_id` 放进监控 Metrics 标签中。

## 官方参考

- [Go · log/slog 结构化日志文档](https://pkg.go.dev/log/slog)
- [Go · Structured Logging with slog 博客](https://go.dev/blog/slog)
