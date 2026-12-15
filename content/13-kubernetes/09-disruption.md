---
id: disruption
title: 主动驱逐与可用性预算
summary: 节点维护时如何避免同时迁走所有出票进程？
---

## PDB 限制主动中断

对匹配标签的健康 Pod 设置 minAvailable 或 maxUnavailable。通过 Eviction API 的主动驱逐受预算约束，节点故障或直接删除不提供同样保护。还需分散到独立故障域。

## 动手验证

```yaml
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata: { name: ticket-worker }
spec:
  minAvailable: 2
  selector:
    matchLabels: { app: ticket-worker }
```

## 独立练习

三个副本仅两个就绪，还能主动驱逐一个健康副本吗？若三个都在同一节点，突然断电能保护多少？

## 参考解答

在该预算下不能再主动移走健康副本。节点突然丢失时三个都可能受影响。配合拓扑分布、替代容量与消费者幂等来处理不可避免的中断。

## 官方参考

- [kubernetes.io](https://kubernetes.io/docs/concepts/workloads/pods/disruptions/)
