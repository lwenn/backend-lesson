---
id: shutdown
title: 优雅关闭与在途请求
summary: 发布新版本时，如何避免正在提交的订单突然断开？
---

## 先停止接收再等待

收到 SIGTERM 后将就绪状态置为失败，预留路由摘除时间，调用 Shutdown 关闭监听并等普通 HTTP 请求结束。关闭数据库必须排在依赖它的请求和任务之后。WebSocket 等已接管连接要单独通知。

假设进程收到退出信号时，一笔下单正在写库，另一条空闲连接等着发下一笔。若立即关闭数据库，第一笔可能在关键步骤失败。若继续接受新工作，则可能永远等不到所有请求完成。先通知流量入口摘除实例，再停止接收新连接，才能让待完成的工作逐渐减少。

## 动手验证

```go
// 在 main 中执行，srv 是 *http.Server，已用另一个 goroutine 启动 ListenAndServe
ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
defer stop()
<-ctx.Done()
drain, cancel := context.WithTimeout(context.Background(), 15*time.Second)
defer cancel()
if err := srv.Shutdown(drain); err != nil {
    log.Printf("drain: %v", err)
    _ = srv.Close()
}
```

这里创建了两种生命周期。第一个 Context 只负责通知主函数开始收尾，第二个控制等待多长时间。Shutdown 会关闭监听器和空闲连接，等待活动连接结束。此时 ListenAndServe 通常会返回 http.ErrServerClosed，不能把它当成致命错误立即退出。若等待超时，记录尚未完成的任务再执行强制关闭。

## 独立练习

为什么不能把已经触发的 ctx 直接传给 Shutdown？平台给 30 秒，摘流花 5 秒，清理资源预留 4 秒，应怎样分配？

## 参考解答

已取消的上下文无法等待请求自然结束。独立等待预算最多 21 秒，再留调度余量。主 goroutine 必须等 Shutdown 返回才退出。用慢测试请求与终止信号重叠，检查客户端结果和订单最终状态。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/net/http#Server.Shutdown)
