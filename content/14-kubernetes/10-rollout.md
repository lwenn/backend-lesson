---
id: '9.4'
title: 用持续流量检验滚动更新
isMilestone: true
milestoneBadge: 实战 M7
summary: 让多个副本在接收请求的同时分批更新，实测错误率与延迟，检查异常时是否能恢复。
---

## 准备与目标

1. 将[探针课](#read/probes)调优后的 `/readyz`、`/healthz` 与[停机处理](#read/shutdown)合入实际 API 镜像，确保新旧两个版本都能正常连接测试依赖。
2. 沿用 `goticket-api-svc` 服务。实验时使用独立命名空间，或确认当前没有 HPA 接管副本数。
3. 在测试集群内通过 `Service` 持续发请求，避免把流量固定到单个 Pod。Prometheus 抓取注解需匹配实际采集配置。

首先区分验证手段：`kubectl port-forward` 通常直接绑定到转发启动时选中的某一个 Pod，一旦该 Pod 在滚动中被替换，端口转发连接就会直接断开。要检验 `Service` 的真实负载均衡与零中断切换效果，必须从集群内向稳定的服务名 `goticket-api-svc` 持续发压，或在响应头/版本接口中记录返回实例的镜像版本，确认流量确实完成了从旧版本到新版本的平滑交接。

## 配置滚动策略与终止宽限期

本实战将 `terminationGracePeriodSeconds` 设为 **35 秒**：在容器收到 `SIGTERM` 之前，先由 `lifecycle.preStop` 阻塞等待 **5 秒**（留给 `EndpointSlice` 与 `kube-proxy` 完成摘流收敛）；扣除这 5 秒后，剩余 **30 秒**才发送 `SIGTERM` 给 Go 进程，足够覆盖应用内设置的 **20 秒** `srv.Shutdown(ctx)` 在途请求排空窗口，防止被 `SIGKILL` 强杀。

需要特别注意版本兼容性：下面清单中的 `preStop.sleep` 动作原生支持需要 **Kubernetes 1.30+**（1.29 需开启特性门控），适合没有 shell 的 Distroless 最小镜像；如果你的集群版本低于 1.30，且容器内包含 shell，请改用 `exec: { command: ["sh", "-c", "sleep 5"] }`，或在 Go 代码收到 `SIGTERM` 后显式等待 5 秒再调用 `Shutdown`。

```yaml deploy/k8s/api-deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: goticket-api
spec:
  replicas: 2
  minReadySeconds: 10
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxUnavailable: 0
      maxSurge: 1
  selector:
    matchLabels:
      app: goticket-api
  template:
    metadata:
      labels:
        app: goticket-api
      annotations:
        prometheus.io/scrape: "true"
        prometheus.io/port: "8080"
        prometheus.io/path: "/metrics"
    spec:
      terminationGracePeriodSeconds: 35
      containers:
        - name: api
          image: goticket-api:lab-v1
          imagePullPolicy: IfNotPresent
          ports:
            - containerPort: 8080
          readinessProbe:
            httpGet: { path: /readyz, port: 8080 }
            periodSeconds: 5
            timeoutSeconds: 2
          livenessProbe:
            httpGet: { path: /healthz, port: 8080 }
            periodSeconds: 10
            timeoutSeconds: 3
          lifecycle:
            preStop:
              sleep:
                seconds: 5
```

时间预算必须留有余量：`preStop` 消耗的正是 `terminationGracePeriodSeconds` 的同一段倒计时。5 秒并不是所有集群的魔法数字，应根据实际节点数量与网络插件的端点同步延迟调整。

## 实验：发布过程采样与观测复盘

1. 在集群内启动持续压测脚本（如 `k6` 或并发 `curl` 循环），保持恒定请求速率，记录总请求数、超时、连接重置和 5xx 数量。
2. 将镜像从 `lab-v1` 滚动更新至 `lab-v2`（或运行 `kubectl rollout restart deployment/goticket-api`），同时用 `kubectl get pods -w` 观察新旧 Pod 状态切换时间线。
3. 对比发布前后及切换瞬间的 Prometheus/Grafana 错误率与 P99 延迟指标；若本机或测试环境开启了 `net/http/pprof`（仅限内部调试端口暴露），顺便抓取一次 CPU 或 Goroutine 采样（如 `go tool pprof http://127.0.0.1:6060/debug/pprof/profile?seconds=10`），评估高压发布或探针轮询期间的额外资源开销。

`rollout restart` 适合检验同版本重启的摘流质量，而将镜像从 `lab-v1` 真正升级到 `lab-v2` 则能通过响应版本号证明流量切流完整。若压测统计中仍出现少量连接重置或 502，把压测失败时间戳与 Pod `Terminating`、端点变更、应用 Shutdown 日志对齐，即可精确定位断点发生在摘流前、排空中还是新实例冷启动阶段。

## 验收清单

- [ ] 能说清 startup、readiness、liveness 的失败后果。 <!-- id:c9_4_1 -->
- [ ] 记录了发布期间请求总数和失败数，说明本次实测结果的适用范围。 <!-- id:c9_4_2 -->
- [ ] 能在本地抓取一次 pprof 数据，并与发布指标一起复盘。 <!-- id:c9_4_3 -->

## 官方参考

- [Kubernetes · Deployment 滚动更新](https://kubernetes.io/zh-cn/docs/concepts/workloads/controllers/deployment/)
- [Kubernetes · Pod 生命周期](https://kubernetes.io/zh-cn/docs/concepts/workloads/pods/pod-lifecycle/)
- [Kubernetes · 容器生命周期回调](https://kubernetes.io/zh-cn/docs/concepts/containers/container-lifecycle-hooks/)
