---
id: pod-scheduling
title: Pod 调度与资源请求
summary: 集群总空闲内存很多，新版本却一直 Pending。
---

## 先过滤再评分：requests、limits 与 QoS

调度器（`kube-scheduler`）分两阶段工作：**过滤（Filtering）** 阶段按节点可分配资源、已承诺的 `requests`、污点容忍（Taint/Toleration）和亲和性规则筛选候选节点；**打分（Scoring）** 阶段再从剩余候选者中选出最优节点。节点实时 CPU/内存利用率低，不等于还有足够可承诺的调度预算。

`requests` 与 `limits` 解决的是完全不同的两件事，组合方式还会直接决定 Pod 的 **QoS Class（服务质量等级）**，进而在节点内存吃紧时决定谁先被 `kubelet` 驱逐或 `OOMKill`：

| QoS 等级 | 触发条件 | 资源保障与内存紧张时的行为 |
| --- | --- | --- |
| `Guaranteed` | 每个容器都同时设置 `requests` 与 `limits`，且 `cpu` 与 `memory` 各自相等 | 最高优先级；节点内存不足时最后才会被杀 |
| `Burstable` | 至少一个容器设置了 `requests` 或 `limits`，但不满足 `Guaranteed` 条件 | 保证拿到 `requests` 的资源，有余量时可突发至 `limits`；超额部分在内存紧张时可能被回收 |
| `BestEffort` | 所有容器均未设置任何 `requests` 与 `limits` | 最低优先级；节点发生内存压力时最先被驱逐或终止 |

对于 GoTicket API 这类核心交易服务，生产环境通常建议至少使用 `Burstable`（合理配置 `requests` 保障基准容量，给予适量 `limits` 应对突发）或 `Guaranteed`（关键核心组件防止内存抖动被杀），避免使用 `BestEffort`。

## 污点容忍与反亲和调度

除了资源数量，运维隔离（例如 GPU 节点、专用压测节点）和高可用打散（不要把所有 API 副本堆在同一台宿主机上）也会参与过滤。下例展示了如何容忍特定污点，并用 `podAntiAffinity` 尽量将同名 Pod 分散到不同节点：

```yaml k8s/scheduling-snippet.yaml
spec:
  template:
    spec:
      tolerations:
        - key: "workload"
          operator: "Equal"
          value: "api"
          effect: "NoSchedule"
      affinity:
        podAntiAffinity:
          preferredDuringSchedulingIgnoredDuringExecution:
            - weight: 100
              podAffinityTerm:
                labelSelector:
                  matchLabels:
                    app: goticket-api
                topologyKey: kubernetes.io/hostname
      containers:
        - name: server
          image: goticket-api:lab-v1
          resources:
            requests:
              cpu: "250m"
              memory: "128Mi"
            limits:
              cpu: "1000m"
              memory: "512Mi"
```

250m 表示四分之一个 CPU 核心的调度预算，3 个副本合计占用 750m CPU 与 384Mi 内存请求。`preferredDuringSchedulingIgnoredDuringExecution` 属于软亲和（尽量打散，实在放不下仍可调度）；若改成 `requiredDuringSchedulingIgnoredDuringExecution` 则成为硬约束，单节点 `kind` 集群中第 2 个副本就会立刻卡在 `Pending`。

## 动手验证：故意申请超大内存复现 Pending

先在本地集群观察当前节点已分配资源与调度情况，再故意提交一个申请 `100Gi` 内存的测试 Pod，直观复现 `FailedScheduling` 事件：

```sh 调度诊断与复现 Pending
kubectl get pods -o wide
kubectl get nodes
# 把下一行的节点名替换为上面查到的实际名称
NODE=goticket-control-plane
kubectl describe node "$NODE"

# 故意申请超过单机容量的 100Gi 内存，复现 Pending
kubectl run mem-hog --image=busybox:1.36 \
  --requests='memory=100Gi' --command -- sleep 300
kubectl get pod mem-hog
kubectl describe pod mem-hog
# 观察完 Events 后清理测试 Pod
kubectl delete pod mem-hog
```

运行 `kubectl describe node` 时重点关注 `Allocated resources` 一栏，对比 `Requests` 百分比而非 `top` 看到的瞬时利用率。在 `kubectl describe pod mem-hog` 的 `Events` 底部，可以看到调度器给出的明确拒绝理由（例如 `0/1 nodes are available: 1 Insufficient memory.`），从而区分是资源不足、污点未容忍还是反亲和冲突。

## 独立练习

两个节点各剩 600Mi 可申请内存，一个 Pod 请求 `1Gi` 内存能否调度？如果集群总剩余内存充足，但加上了强制跨节点反亲和规则（`requiredDuringScheduling`）和 3 个副本，在 2 节点集群中会发生什么？

## 参考解答

一个 Pod 的 `requests` 必须完整落在单台节点上，不能跨两台节点拆分，因此 600Mi + 600Mi 无法调度 `1Gi` 的 Pod。同理，在 2 节点集群上要求 3 个副本彼此严格反亲和，第 3 个副本找不到第 3 台节点，也会停留在 `Pending` 并记录 `FailedScheduling`。排障时务必先读事件详情，再对照单节点可分配余量与拓扑约束。

## 官方参考

- [Kubernetes · 调度器与调度框架](https://kubernetes.io/zh-cn/docs/concepts/scheduling-eviction/kube-scheduler/)
- [Kubernetes · Pod 服务质量类（QoS）](https://kubernetes.io/zh-cn/docs/concepts/workloads/pods/pod-qos/)
- [Kubernetes · 污点与容忍](https://kubernetes.io/zh-cn/docs/concepts/scheduling-eviction/taint-and-toleration/)
