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

终止 Pod 时，端点状态变化和进程停止并非跨组件同步完成。入口可能还在使用旧连接。应用收到终止通知后需要停止接受新任务、等待在途请求，并在宽限期内完成日志和连接池收尾。若有后台任务，还要决定未完成消息是继续处理还是留给下一位消费者。

## ConfigMap 与 Secret

把日志等级、队列名放进 ConfigMap，凭据交给受限 Secret 或外部保管服务。Base64 只是编码。配置最小读取权限，不把明文写进 Git。环境变量形式的配置要通过新进程加载，挂载文件变更还需要应用支持热加载。

环境变量在进程启动时确定，修改 ConfigMap 后已经运行的进程通常仍保留原值。挂载文件可能稍后更新，应用还要主动重新读取并验证。若更新不能被安全热加载，可以让配置版本随 Pod 模板改变，逐批替换实例。Secret 的读取权限应限定到真正使用它的工作负载。

## 容易忽略的细节

存活探针失败会让容器被重启。假设三个副本共用同一数据库，数据库短暂不可用时，重启三个进程无法恢复数据库，还会中断进行中的工作。若缺少依赖确实无法处理请求，可让就绪探针暂时失败。恢复后观察副本重新接流量，并确认重启次数没有增加。

## 官方参考

- [Kubernetes · 探针](https://kubernetes.io/docs/concepts/workloads/pods/probes/)
- [Kubernetes · Secret](https://kubernetes.io/docs/concepts/configuration/secret/)
