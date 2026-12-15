---
id: middleware
title: 中间件链与短路
summary: 拒绝了请求，为什么后面的业务代码还有机会执行？
---

## 分清三种控制

Next 执行剩余链并返回，Abort 阻止尚未执行的处理器，return 退出当前函数。日志在外层包住鉴权和业务处理，就能记录拒绝和成功两条路径。

## 动手验证

```go
r.Use(func(c *gin.Context) {
    start := time.Now()
    c.Next()
    slog.Info("request", "route", c.FullPath(), "status", c.Writer.Status(), "elapsed", time.Since(start))
})
```

## 独立练习

构造一个缺少必要请求头的测试。分别只写 return 和使用 AbortWithStatus 后 return，用计数器记录业务处理器调用次数。

## 参考解答

只退出当前函数时外层调度仍可能继续执行。AbortWithStatus 后返回，业务计数应为零，外层访问日志仍能观测拒绝。预期的 4xx 不应被统一异常处理改成 500。

## 官方参考

- [gin-gonic.com](https://gin-gonic.com/en/docs/)
