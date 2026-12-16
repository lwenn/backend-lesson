---
id: '9.4'
title: 用持续流量检验滚动更新
isMilestone: true
milestoneBadge: 实战 M7
summary: 让多个副本在接收请求的同时分批更新，实测错误率与延迟，检查异常时是否能恢复。
---

## 准备与目标

1. 将[探针课](#read/probes)中的 /readyz、/healthz 和[停机处理](#read/shutdown)合入实际 API。确保两个版本都能连接到测试依赖。
2. 沿用 goticket-api-svc 服务。实验时使用独立命名空间或确认没有 HPA 接管副本数。
3. 在测试集群内通过 Service 发请求，避免把流量固定到单个 Pod。Prometheus 抓取配置需匹配实际服务发现机制。

先区分验证手段。port-forward 通常指向某一个 Pod，它被替换后连接就可能断开。要测试 Service 的实际转发效果，应从集群内向稳定的 Service 名持续发请求，或经过已配置的测试入口。记录每次请求返回的版本号，以确认新旧实例是否都收到过流量。

## 配置滚动策略与终止宽限期

先加载测试镜像。此示例的终止宽限期为 35 秒，应用等待上限为 20 秒。使用支持 sleep 生命周期动作的 Kubernetes 版本，不依赖镜像中存在 shell。若不支持，可移除 lifecycle，在应用中实现有界排空。

```yaml deploy/k8s/api-deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: goticket-api
spec:
  replicas: 2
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
          ports:
            - containerPort: 8080
          readinessProbe:
            httpGet: { path: /readyz, port: 8080 }
            periodSeconds: 5
          livenessProbe:
            httpGet: { path: /healthz, port: 8080 }
            periodSeconds: 10
          lifecycle:
            preStop:
              sleep:
                seconds: 5
```

preStop 消耗的是同一段终止宽限时间。若总时间是 30 秒，预先等待 5 秒后，留给应用收到终止信号并完成收尾的时间就只剩约 25 秒。等待长度要用实际端点传播延迟调整，不能把固定五秒当作所有连接都已排空的保证。

## 实验：发布过程采样

1. 保持恒定请求速率，记录请求总数、超时、连接重置和 5xx。
2. 在测试集群运行 `kubectl rollout restart deployment/goticket-api`，同时观察 Pod 的就绪变化。
3. 对齐新旧版本日志、k6 与 Grafana 时间线。若出现失败，定位它们与端点变更、连接排空或启动的关系。

rollout restart 适合验证相同模板的实例重启。若要证明新版本真正上线，还要在受控测试环境中把镜像更新为已加载的 lab-v2。按秒统计请求量和错误数，记录哪一批 Pod 正在启动、就绪和终止，从时间线定位连接中断发生在哪一步。

## 验收清单

- [ ] 能说清 startup、readiness、liveness 的失败后果。 <!-- id:c9_4_1 -->
- [ ] 记录了发布期间请求总数和失败数，说明本次实测结果的适用范围。 <!-- id:c9_4_2 -->
- [ ] 能在本地抓取一次 pprof 数据，并与发布指标一起复盘。 <!-- id:c9_4_3 -->

## 官方参考

- [Kubernetes · Deployment](https://kubernetes.io/zh-cn/docs/concepts/workloads/controllers/deployment/)
- [Pod 生命周期](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/)
- [Kubernetes · 生命周期钩子](https://kubernetes.io/docs/concepts/containers/container-lifecycle-hooks/)
