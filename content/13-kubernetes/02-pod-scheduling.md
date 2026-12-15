---
id: pod-scheduling
title: Pod 调度与资源请求
summary: 集群总空闲内存很多，新版本却一直 Pending。
---

## 先过滤再评分

调度器按节点可分配资源、已承诺的 requests、污点容忍和亲和规则过滤候选节点，之后才打分选节点。实时利用率低不等于还有足够可承诺的资源。

## 动手验证

```sh
# 使用本地 kind 集群和练习命名空间
kubectl -n goticket get pods -o wide
kubectl -n goticket describe pod "$POD"
kubectl describe node "$NODE"
```

## 独立练习

两个节点各剩 600Mi 可申请内存，Pod 请求 1Gi 能否调度？如果还有强制跨区分布规则呢？

## 参考解答

一个 Pod 不能拆到两台节点。即便资源足够，拓扑和亲和条件也可能使候选集为空。先读 FailedScheduling 事件，再核实单节点余量和实际约束。

## 官方参考

- [kubernetes.io](https://kubernetes.io/docs/concepts/scheduling-eviction/kube-scheduler/)
