---
id: sse
title: SSE 与断线续传
summary: 出票结果只需服务端单向推送，怎样让重连者知道自己漏了什么？
---

## 游标先于连接

事件以空行结束，id 表示可恢复位置。客户端重连可带 Last-Event-ID。服务端必须保留可重放的事件或提供状态查询，Flush 只推动本地缓冲，代理仍可能暂存数据。

## 动手验证

```go
// 注册到本地测试用的 ServeMux
mux.HandleFunc("GET /events", func(w http.ResponseWriter, r *http.Request) {
    w.Header().Set("Content-Type","text/event-stream")
    fmt.Fprint(w,"id: 42\\nevent: ticket\\ndata: ISSUED\\n\\n")
    if err := http.NewResponseController(w).Flush(); err != nil { return }
})
```

## 独立练习

用 curl -N 观察原始记录。上次游标 42，保留窗口从 50 开始，直接发送 50 会漏掉什么？

## 参考解答

43 到 49 的状态变化无法恢复。先返回有版本的订单快照，再从快照对应的游标继续。按登录用户隔离订阅，在请求取消时退出推送循环。

## 官方参考

- [html.spec.whatwg.org](https://html.spec.whatwg.org/multipage/server-sent-events.html)
