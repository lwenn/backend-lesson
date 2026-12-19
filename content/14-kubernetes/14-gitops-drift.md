---
id: gitops-drift
title: 同步、健康与回退的三条证据
summary: Argo CD 显示 Synced，Pod 却拉不到镜像。两个现象能同时成立吗？
---

## 用三条证据协同排障

在 GitOps 体系下排查发布故障，不能只看某一个绿色或红色状态，必须把**三条证据**放在一起交叉印证：

| 证据维度 | 观察对象与命令 | 能证明什么 / 不能证明什么 |
| --- | --- | --- |
| 1. 同步状态（Synced） | `argocd app get goticket-lab` | 只证明集群里的资源声明（如 Deployment 期望镜像）与 Git 一致；**不证明镜像能拉取、容器能启动** |
| 2. 健康状态（Healthy） | `kubectl -n goticket-lab rollout status ...` 与 Pod `READY` | 证明新副本已拉起并通过探针；**不证明旧流量已切换或新接口逻辑正确** |
| 3. Git Commit 与事件时间线 | Git 修订号 + `kubectl get events` + 实际 `imageID` | 把变更动机、节点拉取/调度错误与 Pod 真实运行构建串成因果链 |

因此，**`Synced` 与 `Degraded` 完全可以同时成立**：当 Git 把镜像改成了一个不存在的 `lab-v99` 并同步后，集群 Deployment 的 `spec` 已经与 Git 完全一致（所以显示 `Synced`），但节点拉取镜像失败导致新 Pod 停留在 `ImagePullBackOff`（所以健康状态变为 `Progressing` 或 `Degraded`），同时旧副本可能还在继续响应部分请求。

## 动手验证：收集三条排查证据

沿用上一课 `Application` 名称 `goticket-lab` 作为 Helm release 名，渲染出的 Deployment 名为 `goticket-lab-api`（若自定义了 `releaseName` 请按实际名称替换）。故障发生时按顺序收集以下三条现场证据：

```sh 收集发布状态、按创建时间排序的事件与 Pod 镜像详情
# 1. 查看 Argo CD 同步目标修订与健康状态
argocd app get goticket-lab

# 2. 追踪 Deployment 滚动状态
kubectl -n goticket-lab rollout status deployment/goticket-lab-api --timeout=60s

# 3. 按事件首次/创建时间排序（比 lastTimestamp 更可靠）
kubectl -n goticket-lab get events --sort-by=.metadata.creationTimestamp

# 4. 核对 Pod 实际节点、状态与正在运行的 imageID
kubectl -n goticket-lab get pods -o wide
kubectl -n goticket-lab get pods -o jsonpath='{range .items[*]}{.metadata.name}{"\t"}{.status.containerStatuses[0].imageID}{"\n"}{end}'
```

排序事件时使用 `.metadata.creationTimestamp` 而非 `.lastTimestamp`：新版 Kubernetes 的 `events.k8s.io/v1` 事件或单次触发的新事件往往没有填充 `lastTimestamp`，直接按它排序会把关键报错排错位置。最后还要向测试接口发请求确认响应版本号，排除“虽然回 200 但一直由旧副本兜底”的假象。

## 独立练习

如果 Argo CD 开启了 `selfHeal`，值班人员在故障现场直接用 `kubectl set image` 把集群改回旧镜像，会发生什么？正确的可复核回退流程与留痕证据应当包含哪些内容？

## 参考解答

手工修改会立刻被 `selfHeal` 检测到 `OutOfSync`，控制器随即用 Git 里的故障版本再次覆盖集群，导致现场反复横跳。正确的回退是**在 Git 配置仓库提交 `git revert`（或改回已验证的旧镜像版本）**并等待同步完成；留痕证据应同时包含回退 Git Commit、Argo CD 同步修订号、全部 Pod 的 `imageID`、就绪副本数以及一次真实下单验证记录（回退前需确认旧镜像兼容当前数据库结构）。

## 官方参考

- [Argo CD · 资源健康状态评估](https://argo-cd.readthedocs.io/en/stable/operator-manual/health/)
- [Argo CD · 同步状态与差异检查](https://argo-cd.readthedocs.io/en/stable/user-guide/auto_sync/)
