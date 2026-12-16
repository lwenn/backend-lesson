---
id: rollout
title: 滚动更新的额外容量
summary: 业务需要 4 个就绪实例，发布时为什么调度第 5 个？
---

## 可用下限与临时上限

maxUnavailable 限制允许减少的可用副本数，maxSurge 允许控制器额外创建副本。新副本就绪前旧副本仍可能接流量，正在终止的 Pod 还可能暂时占用资源。

假设当前四个副本都可用。maxUnavailable 为 0，控制器不能为了发布主动把可用数量降到四个以下。maxSurge 为 1 时，可以先创建一个新副本。等新版本通过就绪检查并满足可用条件，再减少一个旧副本。反复执行，直到旧版本全部退出。

## 动手验证

```yaml
replicas: 4
minReadySeconds: 10
strategy:
  type: RollingUpdate
  rollingUpdate:
    maxUnavailable: 0
    maxSurge: 1
```

把片段放在 Deployment 的 spec 中。同步观察新旧 ReplicaSet 和 Pod 状态。若集群没有放下第五个 Pod 的空间，新副本会停在 Pending，旧副本仍在工作。若新版本探针持续失败，则可能已是 Running 但始终不 Ready。正在终止的实例还会临时占用额外资源。

## 独立练习

集群恰好只容纳 4 个实例，新镜像健康，为什么发布仍会卡住？如何选择解决办法？

## 参考解答

旧实例不能先减少，新实例却无处调度。增加临时容量，或先验证 3 个实例也能承载当前峰值再调整不可用预算。回滚也需要容量，发布前检查数据库连接余量。

## 官方参考

- [kubernetes.io](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/)
