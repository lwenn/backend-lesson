---
id: disruption
title: 主动驱逐与可用性预算
summary: 节点维护时如何避免同时迁走所有出票进程？
---

## PDB 限制主动中断

**PodDisruptionBudget（PDB）** 通过设置 `minAvailable` 或 `maxUnavailable`，约束自愿性主动中断（Voluntary Disruption，例如节点维护 `kubectl drain`、集群自动缩容或节点升级）在同一时刻最多可以逐走多少个健康的 Pod。

需要注意 PDB 的保护边界：**它只拦截通过 Kubernetes Eviction API 发起的主动驱逐**，无法阻挡宿主机断电、内核崩溃等非自愿硬件故障，也无法拦截直接执行的 `kubectl delete pod`。因此高可用服务还需要同时结合 `podAntiAffinity`（第 2 课）将副本分散到不同节点或可用区。

假设 `goticket-worker` 共有 3 个副本，下面配置要求维护期间至少保留 2 个健康出票 Worker：

```yaml k8s/pdb-worker.yaml
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: goticket-worker-pdb
spec:
  minAvailable: 2
  selector:
    matchLabels:
      app: goticket-worker
```

当 3 个 `app: goticket-worker` 副本全部就绪时，`ALLOWED DISRUPTIONS` 为 `1`，说明可以安全驱逐其中 1 个；在替代副本在新节点就绪之前，第 2 个驱逐请求会被 Eviction API 拒绝并等待，直到健康数重新回到 3。

## 动手验证：模拟节点排空（drain）与阻塞陷阱

应用上面的 PDB 后，在多节点测试集群上使用 `kubectl drain` 验证驱逐保护效果，并在演练结束后记得用 `kubectl uncordon` 恢复节点可调度状态：

```sh 查看 PDB 状态与节点驱逐演练
kubectl apply -f k8s/pdb-worker.yaml
kubectl get pdb goticket-worker-pdb

# 将 <NODE_NAME> 替换为实际 Worker 节点名执行排空演练
kubectl drain <NODE_NAME> --ignore-daemonsets --delete-emptydir-data

# 观察允许中断数与事件；演练完成后恢复节点可调度
kubectl uncordon <NODE_NAME>
```

配置 PDB 时有一个极具破坏性的经典陷阱：**单副本配合零容忍预算（例如 `replicas: 1` 且设置了 `minAvailable: 1` 或 `maxUnavailable: 0`）**。此时 `ALLOWED DISRUPTIONS` 永远等于 `0`：每当运维人员或云厂商自动维护尝试执行 `kubectl drain` 时，驱逐会被 PDB 无限期阻塞，最终导致节点维护卡死甚至升级失败。因此，单副本实验或可中断任务不应配置 `maxUnavailable: 0`，或者至少保持 `replicas >= 2` 且留出 ≥ 1 个可中断余量。

## 独立练习

如果 3 个 `goticket-worker` 副本当前只有 2 个处于 `Ready`（第 3 个正在重启），此时运维人员发起 `kubectl drain` 能否成功驱逐其中 1 个健康副本？如果 3 个副本不幸全部调度到了同一台节点上，该节点突然物理断电时 PDB 能保住几个？

## 参考解答

在 `minAvailable: 2` 的预算下不能再主动驱逐，当前健康数已到达底线（`ALLOWED DISRUPTIONS = 0`），`kubectl drain` 会阻塞等待第 3 个副本恢复就绪。如果 3 个副本全部在同一节点且发生物理断电，PDB 无法保护任何副本（全部下线）；必须同时依靠反亲和打散到多节点、预留替代容量以及 Worker 消费幂等去重来应对非自愿中断。

## 官方参考

- [Kubernetes · 为应用配置中断预算（PDB）](https://kubernetes.io/zh-cn/docs/tasks/run-application/configure-pdb/)
- [Kubernetes · 主动中断与 PDB 概念](https://kubernetes.io/zh-cn/docs/concepts/workloads/pods/disruptions/)
