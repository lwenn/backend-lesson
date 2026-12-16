---
id: pod-scheduling
title: Pod 调度与资源请求
summary: 集群总空闲内存很多，新版本却一直 Pending。
---

## 先过滤再评分

调度器按节点可分配资源、已承诺的 requests、污点容忍和亲和规则过滤候选节点，之后才打分选节点。实时利用率低不等于还有足够可承诺的资源。

第一份清单的每个 API Pod 请求 250m CPU 和 128Mi 内存。250m 表示四分之一个 CPU 的调度请求，调度三个副本就要为它们合计计入 750m。即使进程当前空闲，这些请求也已经占用节点的可分配预算。limits 则主要约束运行时可用资源，两者的作用时间不同。

## 动手验证

```sh
# 使用本地 kind 集群和练习命名空间
kubectl get pods -o wide
kubectl get nodes
# 把下一行的名称替换为上面查到的值
POD=goticket-api-example NODE=goticket-control-plane
kubectl describe pod "$POD"
kubectl describe node "$NODE"
```

先运行 `kubectl get nodes` 获取节点名，用 get pods 找到待调度的名称，分别设置 NODE 和 POD 变量。Pending 的 Pod 可能还没有所属节点，应检查各候选节点。对照 Events 里的拒绝原因与节点 Allocated resources，分别识别资源不足、污点和拓扑限制。

## 独立练习

两个节点各剩 600Mi 可申请内存，Pod 请求 1Gi 能否调度？如果还有强制跨区分布规则呢？

## 参考解答

一个 Pod 不能拆到两台节点。即便资源足够，拓扑和亲和条件也可能使候选集为空。先读 FailedScheduling 事件，再核实单节点余量和实际约束。

## 官方参考

- [kubernetes.io](https://kubernetes.io/docs/concepts/scheduling-eviction/kube-scheduler/)
