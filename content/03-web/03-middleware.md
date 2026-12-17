---
id: middleware
title: 中间件链与短路
summary: 鉴权中间件明明已经拒绝了请求，为什么后面的下单代码还是执行了？看清 Next、Abort 与 return 的区别。
---

## 洋葱模型与三种控制流

每个接口都要写日志、做鉴权、统计耗时，总不能在每个 Handler 里复制一遍。Gin 使用**洋葱模型中间件链**：请求先从外到内穿过所有前置中间件，到达业务 Handler，再从内到外回到外层中间件收尾：

```text Gin 中间件洋葱模型与短路示意图
请求进入 ──▶ [1. 日志中间件: 记录 start]
               │ 调用 c.Next()
               ▼
             [2. 鉴权中间件]
               ├── 校验失败: c.AbortWithStatusJSON(401, ...) + return  ──▶ 短路！不再进 Handler
               └── 校验通过: c.Next()
                              ▼
                            [3. 业务 Handler: 创建订单]
               ▲              │ 处理完成返回
               └──────────────┘
             [1. 日志中间件恢复执行: 读取最终 status 与 time.Since(start)]
```

新手最容易踩的坑是分不清三个动作：**`c.Next()`** 暂停当前函数去跑内层链，内层跑完再回来继续执行 `c.Next()` 后面的代码；**`c.Abort()`** 只把索引标为“不要再执行后续尚未跑到的中间件和 Handler”，但**不会立刻退出当前函数**——如果不紧跟着写 `return`，当前函数在 `Abort()` 后面的代码依然会执行；反之如果只写 `return` 而忘了 `c.Abort()`，Gin 调度器返回上一层后仍会继续推进后面的 Handler！

另外注意：对于 404 未命中任何路由的请求，`c.FullPath()` 返回空字符串 `""`，记日志时可回退记录 `r.URL.Path` 或固定标记 `"unmatched"`。

## 动手验证

复用上一节安装了 Gin 的目录，将下方代码保存为 `main.go` 运行（`go run main.go`）：

```go main.go
package main

import (
	"log"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
)

func main() {
	r := gin.New()

	// 1. 访问日志放在最外层：这样连被鉴权拦截的 401 请求也能记下来
	r.Use(func(c *gin.Context) {
		start := time.Now()
		c.Next()
		route := c.FullPath()
		if route == "" {
			route = "UNMATCHED"
		}
		log.Printf("route=%s status=%d elapsed=%v", route, c.Writer.Status(), time.Since(start))
	})

	// 2. 模拟鉴权中间件
	auth := func(c *gin.Context) {
		if c.GetHeader("X-Token") != "secret" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
			return // 必须 Abort + return 双重配合
		}
		c.Next()
	}

	r.POST("/orders", auth, func(c *gin.Context) {
		log.Println("handler executed!")
		c.JSON(http.StatusCreated, gin.H{"order_id": 1})
	})

	_ = r.Run("127.0.0.1:8080")
}
```

用 `curl -i -X POST http://127.0.0.1:8080/orders` 测试无头请求（看到 `401` 且服务端没打印 `handler executed!`）；再带上 `-H 'X-Token: secret'` 测试放行路径（看到 `201` 和日志）。注意：第 10 课我们会把标准 `log` 升级为带 `request_id` 的结构化 `log/slog`。

## 独立练习

如果把上面 `auth` 中间件里的 `c.AbortWithStatusJSON(...)` 改成普通的 `c.JSON(401, ...); return`（去掉 `Abort`），请求无头访问 `/orders` 时会发生什么？业务 Handler 还会运行吗？

## 参考解答

业务 Handler **仍然会被执行**！因为没有调用 `c.Abort()`，Gin 会继续调度链上的下一个函数，导致客户端先收到 401 后又继续创建了订单（甚至把 201 JSON 拼在 401 正文后面）。必须使用 `c.AbortWithStatusJSON(...)` 并紧接着 `return`。

## 官方参考

- [Gin · 使用中间件官方文档](https://gin-gonic.com/en/docs/examples/using-middleware/)
- [Gin · gin.Context Abort 方法文档](https://pkg.go.dev/github.com/gin-gonic/gin#Context.Abort)
