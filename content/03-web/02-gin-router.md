---
id: gin-router
title: Gin 的路由树与参数
summary: 同一前缀下如何同时提供场次列表、详情和统计？
---

## 注册与查找

Gin 按 HTTP 方法组织压缩前缀树，静态路径和动态参数参与匹配，参数暂存在本次请求的 Context。路由分组在注册时组合前缀和处理链。不要把请求对象保存给后台任务。

## 动手验证

```go
api := r.Group("/api/v1")
api.GET("/events/:id", func(c *gin.Context) {
    id, err := strconv.ParseInt(c.Param("id"), 10, 64)
    if err != nil || id < 1 { c.AbortWithStatus(400); return }
    c.JSON(200, gin.H{"event_id": id})
})
```

## 独立练习

分别请求 /events/0、/events/42、/events/42/seats，均带组前缀。哪个根本不会进入处理器？

## 参考解答

前两个分别得到 400、200，最后一个缺少匹配的子路由。静态统计端点需单独注册，并测试它不会被动态参数当成数字解析。

## 官方参考

- [gin-gonic.com](https://gin-gonic.com/en/docs/)
