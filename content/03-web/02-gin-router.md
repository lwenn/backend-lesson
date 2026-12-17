---
id: gin-router
title: Gin 的路由树与参数
summary: 同一前缀下如何同时提供场次列表、详情和统计？用压缩前缀树理解 Gin 路由注册与参数提取。
---

## 多分支压缩前缀树（Radix Tree）查找全过程

相比标准库，真实工程常选用 **Gin** 等 Web 框架，因为它们原生集成了路由分组、中间件链、JSON 绑定与字段校验。Gin 底层为每种 HTTP 方法（`GET`、`POST` 等）各自维护一棵**压缩前缀树（Radix Tree）**：把没有分叉的连续静态字符压缩成一条边，分叉处才拆出子节点，从而用极少内存和极浅层数完成匹配。

```text Gin Radix Tree 多分支查找示意图 (GET 方法)
/api/v1/
  ├── events
  │     ├── /stats           (静态节点：优先级最高，精确匹配)
  │     ├── /:id             (参数节点：单段匹配 -> c.Param("id"))
  │     │     └── /seats     (子节点：匹配 /api/v1/events/42/seats)
  │     └── /*filepath       (通配节点：匹配剩余全部路径，须在末尾)
  └── orders/:id
```

以 `GET /api/v1/events/42/seats` 为例，路由树的查找分四步走完：
1. 先按请求方法 `GET` 找到对应的根节点，沿着压缩边匹配共同前缀 `/api/v1/events`；
2. 检查剩余路径 `/42/seats`：先尝试匹配静态子节点 `/stats`，首字符不匹配，跳过；
3. 落入单段参数子节点 `/:id`，读取到下一个 `/` 为止的 `"42"` 存入参数表；
4. 沿着 `/:id` 继续向下匹配静态子节点 `/seats`，完全匹配且已到路径末尾，命中对应 Handler！

这里有三个层次清晰的分工：**路由树**只管 URL 形状是否匹配；**Handler 参数解析**负责用 `strconv.ParseInt(c.Param("id"), 10, 64)` 检查是不是合法正整数；**Service / DB** 才去检查这个编号的场次到底存不存在。

## 单段参数、通配参数与查询参数提取

新手最容易混淆路径参数（Path Parameter）和查询参数（Query Parameter），下表对比所有常用提取方式：

| 用法 / API | 匹配或提取来源 | 示例 URL 与结果 | 常见误区与限制 |
| --- | --- | --- | --- |
| `:id` 与 `c.Param("id")` | 匹配**单个路径段**（遇到 `/` 停止，非空） | `/events/42` -> `"42"` | 同一父节点下不能同时注册 `/:id` 和 `/:slug`（启动 panic） |
| `*filepath` 与 `c.Param("filepath")` | 匹配**剩余全部路径**（含多个 `/`） | `/static/css/a.css` -> `"/css/a.css"` | 只能写在路由最末尾，不能再挂子节点，且包含前导 `/` |
| `c.Query("status")` | 提取 `?` 后的查询参数 | `?status=open` -> `"open"`；未传 -> `""` | 无法区分“没传”和“传了空串 `?status=`” |
| `c.DefaultQuery("page", "1")` | 未传时自动回退默认值 | 未传 `page` -> `"1"`；`?page=` -> `""` | 传了空参数名 `?page=` 时仍返回空串而非 `"1"` |
| `c.GetQuery("status")` | 返回 `(value, exists)` 二元组 | `?status=` -> `("", true)`；未传 -> `("", false)` | 需要严格区分“不筛选”与“筛选空值”时必须用它 |

## 为什么 gin.Context 禁止跨协程传递

为了在高并发下避免每次请求都反复分配和回收结构体，Gin 内部使用 `sync.Pool` 对象池复用 `*gin.Context`。**当你的 Handler 函数返回的一瞬间，Gin 会立刻调用 `c.reset()` 清空其中所有字段，并把这块内存归还池中，马上分配给下一个进来的用户请求**！

如果你在 Handler 里直接写了 `go func() { log.Println(c.ClientIP(), c.Param("id")) }()`，主 Handler 返回后后台协程还在运行，读到的极可能是**另一个毫不相干用户的 IP 和请求参数**，甚至引发并发读写 panic。正确做法只有两个：要么在启动 `go` 前把需要的字符串值（如 `id := c.Param("id")`）拷贝到普通局部变量；要么调用 Gin 提供的 **`cp := c.Copy()`** 生成一份脱离对象池的只读副本再传入协程。

## 动手验证

先在独立实验目录（或你的 `goticket` 工程根目录）安装 Gin，让本章和后面几课的代码都能直接跑通：

```sh 安装 Gin 依赖
go mod init ginlab   # 若已在 goticket 目录可跳过此行
go get github.com/gin-gonic/gin
```

保存为 `main.go` 并执行 `go run main.go`，然后用 `curl` 分别测试静态路由、参数路由、查询参数默认值和多余路径段：

```go main.go
package main

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
)

func main() {
	r := gin.New()
	api := r.Group("/api/v1")

	api.GET("/events/stats", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"total_events": 3})
	})

	api.GET("/events/:id", func(c *gin.Context) {
		id, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil || id < 1 {
			c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": "invalid event id"})
			return
		}
		page := c.DefaultQuery("page", "1")
		c.JSON(http.StatusOK, gin.H{"event_id": id, "page": page})
	})

	_ = r.Run("127.0.0.1:8080") // 学习阶段先用 r.Run 快速启动，第 16 课改用带超时的 http.Server
}
```

```sh 另一个终端验证匹配优先级与 400/404
curl -i http://127.0.0.1:8080/api/v1/events/stats
curl -i "http://127.0.0.1:8080/api/v1/events/42?page=2"
curl -i http://127.0.0.1:8080/api/v1/events/0
curl -i http://127.0.0.1:8080/api/v1/events/42/seats
```

## 独立练习

1. 上面 4 个 `curl` 请求中，哪一个根本不会进入 `:id` 处理函数？如果删掉 `/events/stats` 路由再请求它，会发生什么？
2. 如果需要写一个接口 `/assets/*filepath` 托管静态路径，能否同时在 `/assets` 下再注册一个 `/assets/:category/list`？如果写在一起会怎样？

## 参考解答

1. `/api/v1/events/42/seats` 根本不会进入处理器，路由树直接返回 `404`。`/events/stats` 在注册静态路由时会精确命中并返回 `200`；一旦删掉静态路由，`"stats"` 就会被 `:id` 参数吞掉并因 `ParseInt` 失败而返回 `400`。因此务必单独注册静态端点并用测试覆盖。
2. 不能。Gin 的 Radix Tree 禁止在同一个父节点下同时挂载命名参数（`:category`）和通配参数（`*filepath`），注册时会在启动阶段直接 `panic` 报错。

## 官方参考

- [Gin · 路由与参数官方文档](https://gin-gonic.com/en/docs/examples/querystring-param/)
- [Gin · 路由分组官方文档](https://gin-gonic.com/en/docs/examples/grouping-routes/)
- [Gin · 在中间件或处理器中使用 Goroutine](https://gin-gonic.com/en/docs/examples/goroutines-inside-a-middleware/)
