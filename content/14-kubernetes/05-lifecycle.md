---
id: '8.3'
title: 配置管理与优雅生命周期
summary: 配置注入、探针与 Go 进程优雅退出，避免滚动更新与缩容时出现 502 竞态错误。
---

## Go 优雅停机与端点摘流竞态

Kubernetes 终止一个 Pod 时，**发送 `SIGTERM` 给容器进程**与**从 `EndpointSlice` / `kube-proxy` / Ingress 摘除该 Pod IP** 是两条并行异步执行的路径。如果在收到 `SIGTERM` 的瞬间就立刻调用 `srv.Shutdown(ctx)` 关闭监听端口，节点或入口控制器可能还没来得及刷新转发规则，新来的请求依然会被送到正在退出的容器上，直接触发客户端 `502 Bad Gateway` 或连接重置。

因此，收到 `SIGTERM` 后应当先将 `/readyz` 置为 `503` 停止对外宣称就绪，**等待一个短暂的摘流宽限期（例如 5 秒，或配合 Pod 模板的 `lifecycle.preStop` 等待）**，让正在传播的路由规则完成收敛并处理完在途请求，再调用 `srv.Shutdown(ctx)`：

```go 独立演示 · graceful/main.go
package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"sync/atomic"
	"syscall"
	"time"
)

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	var ready atomic.Bool
	ready.Store(true)
	mux.HandleFunc("/readyz", func(w http.ResponseWriter, r *http.Request) {
		if !ready.Load() {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
	})

	srv := &http.Server{
		Addr:              ":8080",
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}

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

	// 1. 先让 /readyz 返回 503，并留出等待 kube-proxy / Ingress 摘除端点的窗口
	ready.Store(false)
	slog.Info("draining traffic before shutdown...")
	time.Sleep(5 * time.Second)

	// 2. 停止接收新连接，等待已有在途请求处理完毕，再关闭数据库连接池等资源
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		slog.Error("forced shutdown", "err", err)
	}
	slog.Info("server stopped cleanly")
}
```

在实际集群中，也可以把这段 5 秒等待放进 Pod 的 `lifecycle.preStop` 钩子（`preStop` 完成前不会发送 `SIGTERM`），但确保与应用的 `Shutdown` 超时之和小于 `terminationGracePeriodSeconds`（默认 30 秒，将在第 10 课实战中展开计算）。如果有后台消息消费者，还需在 `srv.Shutdown` 后通知 Worker 停止拉取新消息并等待当前事务提交。

## ConfigMap 与 Secret 完整注入示例

把日志级别、端口、队列名等非敏感配置放入 **ConfigMap**，把数据库密码、JWT 密钥等敏感凭据放入 **Secret**（注意 Secret 中的 Base64 只是编码而非加密，生产环境需配合 etcd 静态加密或外部密钥管理，且严禁把真实凭据明文提交到 Git）。

配置可通过 `envFrom` 批量注入为环境变量，也可通过 `volumes` + `volumeMounts` 挂载为容器内的文件：

```yaml k8s/config-secret.yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: goticket-config
data:
  LOG_LEVEL: "info"
  QUEUE_NAME: "ticket.issue"
  app.yaml: |
    feature_seat_map: true
    reserve_ttl_seconds: 300
---
apiVersion: v1
kind: Secret
metadata:
  name: goticket-secret
type: Opaque
stringData:
  DATABASE_DSN: "postgres://goticket:lab-pass@postgres-svc:5432/goticket?sslmode=disable"
  JWT_SIGNING_KEY: "replace-with-local-dev-secret"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: goticket-api
spec:
  replicas: 2
  selector:
    matchLabels:
      app: goticket-api
  template:
    metadata:
      labels:
        app: goticket-api
    spec:
      containers:
        - name: server
          image: goticket-api:lab-v1
          envFrom:
            - configMapRef:
                name: goticket-config
            - secretRef:
                name: goticket-secret
          volumeMounts:
            - name: app-config-vol
              mountPath: /etc/goticket
              readOnly: true
      volumes:
        - name: app-config-vol
          configMap:
            name: goticket-config
            items:
              - key: app.yaml
                path: app.yaml
```

环境变量在容器启动时固化，更新 `ConfigMap` 或 `Secret` 后，运行中的 Pod 不会自动刷新环境变量；若采用 `volumeMounts` 挂载文件，kubelet 会在几十秒内同步更新文件（前提是未使用 `subPath`），但应用程序仍需主动监听重载才生效。更可靠的工程做法是让配置哈希随 Pod 模板注解一起变更（例如 Helm 中注入 `checksum/config`），触发安全的滚动替换。

## 容易忽略的细节

- 区分三个生命周期端点：`/healthz`（`livenessProbe`）只检查进程自身是否死锁；`/readyz`（`readinessProbe`）用于控制是否接流量（包括优雅停机摘流与依赖暂不可用）；下一课我们将专门分析探针参数调优与雪崩误杀问题。
- 为 Secret 配置最小粒度的 RBAC 权限，仅允许真正需要读取该凭据的命名空间与 ServiceAccount 访问。

## 官方参考

- [Kubernetes · Pod 生命周期与优雅终止](https://kubernetes.io/zh-cn/docs/concepts/workloads/pods/pod-lifecycle/)
- [Kubernetes · ConfigMap 配置](https://kubernetes.io/zh-cn/docs/concepts/configuration/configmap/)
- [Kubernetes · Secret 密钥管理](https://kubernetes.io/zh-cn/docs/concepts/configuration/secret/)
