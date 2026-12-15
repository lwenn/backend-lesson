---
id: '8.3'
title: 配置管理与优雅生命周期
summary: 配置管理、探针与 Go 进程退出。分清容器是否活着、能否接流量和是否完成启动。
---

## 三大探针与 Go 优雅停机（Graceful Shutdown）

startupProbe 成功后再启用其他探针。readiness 失败通常让 Pod 暂停接收新流量，liveness 连续失败达到阈值会触发容器重启。终止时端点更新和进程退出可能并行。用 SIGTERM 触发 Shutdown，明确停止接流量与等待请求的时间预算。

```go 独立演示 · graceful/main.go
package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"sync/atomic"
	"time"
)

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) })

	var ready atomic.Bool
    ready.Store(true)
    mux.HandleFunc("/readyz", func(w http.ResponseWriter, r *http.Request) {
        if !ready.Load() { w.WriteHeader(http.StatusServiceUnavailable); return }
        w.WriteHeader(http.StatusOK)
    })
    srv := &http.Server{Addr: ":8080", Handler: mux, ReadHeaderTimeout: 5*time.Second}

	go func() {
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			slog.Error("server crashed", "err", err)
			os.Exit(1)
		}
	}()

	// 阻塞等待 K8s 发送的 SIGTERM 或本地 Ctrl+C (SIGINT)
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit
    ready.Store(false)

	slog.Info("shutting down gracefully...")
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	// 停止接收新连接，等待已有请求处理完毕，再关闭数据库连接池
	if err := srv.Shutdown(ctx); err != nil {
		slog.Error("forced shutdown", "err", err)
	}
}
```

## ConfigMap 与 Secret

把日志等级、队列名放进 ConfigMap，凭据交给受限 Secret 或外部保管服务。Base64 只是编码。配置最小读取权限，不把明文写进 Git。环境变量形式的配置要通过新进程加载，挂载文件变更还需要应用支持热加载。

## 容易忽略的细节

- **千万不要在 `livenessProbe` 里检查数据库或 Redis 连通性**！否则数据库短暂抖动会导致 K8s 同时重启你所有的后端 Pod，引发雪崩。依赖检查只应放在 `readinessProbe` 中。

## 官方参考

- [Kubernetes · 探针](https://kubernetes.io/docs/concepts/workloads/pods/probes/)
- [Kubernetes · Secret](https://kubernetes.io/docs/concepts/configuration/secret/)
