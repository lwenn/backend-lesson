---
id: shutdown
title: 优雅关闭与在途请求
summary: 发布新版本重启服务时，如何保证正在写库的订单不被一刀切断，同时又不再放进新请求？
---

## 先停止接收再等待在途请求

直接 `kill -9` 或进程直接退出，会让正在执行扣库存的请求在半路断掉，买家收到连接重置错误，服务端也说不清到底有没有提交成功。优雅关闭（Graceful Shutdown）要按固定时序把门一扇一扇关上：

```text 优雅关闭时序图
收到 SIGTERM ──▶ 1. 置就绪探针为未就绪（让网关/负载均衡停止转发新流量，留几秒摘流缓冲）
                 2. 调用 srv.Shutdown(drainCtx)：立刻关闭监听端口 & 空闲连接，
                    但保留“正在处理中的活动连接”，等它们写完响应
                 3. ListenAndServe 返回 http.ErrServerClosed（正常退出信号，非故障！）
                 4. 确认所有在途请求和后台 Worker 结束 ──▶ 5. 最后再关闭数据库与 Redis 连接池
```

切记关闭顺序：**关闭数据库连接池必须排在 `srv.Shutdown` 返回之后**。如果先关了数据库，还活着的请求写库就会全部报错；如果用已取消的 `ctx` 传给 `srv.Shutdown`，它根本不会等在途请求，会直接失效。

## 动手验证

保存为独立完整的 `main.go` 并运行 `go run main.go`（Go 1.23+）。该程序注册了一个刻意耗时 4 秒的 `/slow` 接口：

```go main.go
package main

import (
	"context"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /slow", func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(4 * time.Second)
		_, _ = io.WriteString(w, "done\n")
	})

	srv := &http.Server{Addr: "127.0.0.1:8080", Handler: mux, ReadHeaderTimeout: 5 * time.Second}

	go func() {
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("listen: %v", err)
		}
	}()
	log.Println("listening on 127.0.0.1:8080")

	// 1. 等待 Ctrl+C (SIGINT) 或容器停止信号 (SIGTERM)
	sigCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	<-sigCtx.Done()
	log.Println("shutting down, waiting for in-flight requests...")

	// 2. 必须新建独立的超时 Context 给 Shutdown 等待收尾
	drainCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(drainCtx); err != nil {
		log.Printf("forced close: %v", err)
		_ = srv.Close()
	}
	log.Println("server exited cleanly")
}
```

打开第二个终端执行 `curl -i http://127.0.0.1:8080/slow`，并在 1 秒内回到服务端终端按 `Ctrl+C`。你会看到服务端打印 `shutting down...`，**耐心等完剩下的 3 秒让 `curl` 顺利拿到 `200 OK` 与 `done`**，然后才打印 `server exited cleanly`；与此同时再开第三个请求访问 `/slow`，会立刻被拒绝连接，证明新流量已被拦下。

## 独立练习

1. 为什么不能直接把触发收尾的 `sigCtx` 传给 `srv.Shutdown(sigCtx)`？
2. 假设容器平台在发 `SIGTERM` 后总共只给 `30 秒`宽限期，其中流量摘除等待占 5 秒，关闭数据库和日志刷盘预留 4 秒，那么留给 `srv.Shutdown` 的超时时间最多应设为多少？

## 参考解答

1. `<-sigCtx.Done()` 返回时说明 `sigCtx` 已经处于已取消状态；把已取消的 Context 传给 `srv.Shutdown`，函数会立刻返回错误而不等待任何在途请求。
2. `30 - 5 - 4 = 21 秒`，工程上通常再留 1~2 秒调度余量（如设 `18~20 秒`），确保在平台发 `SIGKILL` 强杀前顺利执行完后续的数据库关闭。

## 官方参考

- [Go · http.Server.Shutdown 文档](https://pkg.go.dev/net/http#Server.Shutdown)
- [Go · os/signal.NotifyContext 文档](https://pkg.go.dev/os/signal#NotifyContext)
