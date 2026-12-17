---
id: rollout
title: 滚动更新的额外容量
summary: 业务需要 3 个就绪实例，发布时为什么会调度第 4 个？
---

## 可用下限与临时上限演进表

Deployment 默认的滚动更新策略通过 `maxUnavailable` 与 `maxSurge` 两个参数控制新旧 ReplicaSet 的交替节奏：
- **`maxUnavailable`**：滚动更新期间允许少于期望 `replicas` 的最大不可用副本数。设为 `0` 表示任何时刻都必须保持至少 3 个可用实例。
- **`maxSurge`**：允许超出期望 `replicas` 临时多创建的新副本上限。设为 `1` 表示集群内最多同时存在 `3 + 1 = 4` 个该 Deployment 的 Pod。

同时设置 **`minReadySeconds: 10`** 表示：一个新 Pod 即使通过了 `readinessProbe` 变成 `Ready`，控制器也必须等待它稳定运行满 10 秒未发生崩溃，才将其计入 `Available`（可用），进而继续缩减下一个旧副本。这能有效拦截“刚启动几秒就 OOM 或 panic 退出”的坏版本，避免坏包瞬间替换完所有实例。

以 **3 个副本、`maxUnavailable: 0`、`maxSurge: 1`、`minReadySeconds: 10`** 为例，一次正常升级的步骤演进如下：

| 阶段 | 旧 RS 就绪数 | 新 RS 就绪数 | 新 RS 创建中/稳定中 | 集群总 Pod 数 | 控制器动作说明 |
| --- | --- | --- | --- | --- | --- |
| 0. 初始状态 | 3 | 0 | 0 | 3 | 全量运行旧版本 `lab-v1` |
| 1. 触发扩容 | 3 | 0 | 1（启动中） | 4 | 因 `maxUnavailable=0`，先多建 1 个新副本 `lab-v2` |
| 2. 稳定等待 | 3 | 1 | 0（满 10s） | 4 | 新副本就绪并持续满足 `minReadySeconds: 10` 后计为可用 |
| 3. 缩旧扩新 | 2 | 1 | 1（启动中） | 4 | 缩减 1 个旧副本，同时创建第 2 个新副本 |
| 4. 重复交替 | 1 | 2 | 1（启动中） | 4 | 保持可用始终 ≥ 3，直到第 3 个新副本稳定 |
| 5. 发布完成 | 0 | 3 | 0 | 3 | 全部旧副本退出，只保留 `lab-v2` 3 个副本 |

## 动手验证：配置策略与常用 rollout 命令

将下面的策略字段添加到 `Deployment` 的 `spec` 中，并在执行镜像变更后使用 `kubectl rollout` 系列命令观察状态、历史、暂停与回退：

```yaml k8s/rolling-strategy.yaml
spec:
  replicas: 3
  minReadySeconds: 10
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxUnavailable: 0
      maxSurge: 1
```

在本地集群执行一次镜像更新后，配合以下命令跟踪与控制发布进程：

```sh 控制与回退滚动更新
# 触发更新（或通过修改清单后 kubectl apply）
kubectl set image deployment/goticket-api server=goticket-api:lab-v2

# 实时跟踪滚动进度（非零退出码表示超时或失败）
kubectl rollout status deployment/goticket-api --timeout=120s

# 暂停与恢复发布（适合发布到第一批新副本时人工观察指标）
kubectl rollout pause deployment/goticket-api
kubectl rollout resume deployment/goticket-api

# 查看历史修订并回退到上一版本
kubectl rollout history deployment/goticket-api
kubectl rollout undo deployment/goticket-api
```

若集群当前节点剩余资源放不下第 4 个 Pod，新副本会一直停留在 `Pending`，但 `maxUnavailable: 0` 会保住 3 个旧副本继续服务。若新镜像本身有 Bug 导致探针失败，新 Pod 会卡在 `Running (0/1 Ready)`，整个发布也会自动停在阶段 1 不会继续替换旧副本。此外，正在 `Terminating`（优雅停机排空）的旧 Pod 在完全退出前仍会临时占用节点内存和数据库连接。

## 独立练习

如果集群的可用资源恰好只能容纳 3 个 `goticket-api` 实例，新镜像完全健康，为什么在 `maxUnavailable: 0, maxSurge: 1` 下发布仍会卡死？有哪些工程解法？

## 参考解答

因为 `maxUnavailable: 0` 禁止先缩减旧副本，而集群已经没有空间调度第 4 个新副本，形成资源死锁。解法有二：一是平时为集群保留至少可容纳一个 `maxSurge` 副本的缓冲容量；二是若确认业务允许在低峰期短时降容至 2 副本，可将该策略调整为 `maxUnavailable: 1, maxSurge: 0`（先杀一个旧副本腾出空间，再启动新副本）。同时发布与回退前都要核对数据库连接数余量。

## 官方参考

- [Kubernetes · Deployment 滚动更新与回退](https://kubernetes.io/zh-cn/docs/concepts/workloads/controllers/deployment/)
