---
id: sse
title: SSE 与断线续传
summary: 出票结果只需服务端单向推送，怎样让重连者知道自己漏了什么？
---

## 游标先于连接

一次普通查询在写完结果后结束。SSE 让服务端先返回成功状态和 `text/event-stream`，随后在同一响应体中按事件不断追加文本。空行标志一条事件结束，event 是事件类型，data 是内容，id 是消费位置。必须及时刷新缓冲区，否则客户端可能等到连接关闭才一次收到全部事件。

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

片段只发送一条通知，处理器返回就会结束响应。连续推送要循环等待事件或请求取消。假设最后收到 42，断线期间出现 43 和 44。重连时先验证订阅者，再从保存的记录读取大于 42 的事件，并用编号去重。如果历史只保留到最近的 50 起，应通知调用方重新获取订单快照，再从新游标继续。

## 独立练习

用 curl -N 观察原始记录。上次游标 42，保留窗口从 50 开始，直接发送 50 会漏掉什么？

## 参考解答

43 到 49 的状态变化无法恢复。先返回有版本的订单快照，再从快照对应的游标继续。按登录用户隔离订阅，在请求取消时退出推送循环。

## 官方参考

- [html.spec.whatwg.org](https://html.spec.whatwg.org/multipage/server-sent-events.html)
