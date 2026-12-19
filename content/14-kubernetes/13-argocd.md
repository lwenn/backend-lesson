---
id: argo
title: Argo CD 与 GitOps 同步
summary: 把配置仓库当作期望状态。CI 负责测试和构建，Argo CD 负责比较、同步和报告健康状态。
---

## GitOps 闭环与声明 Application

在 GitOps 模式下，Git 配置仓库是集群期望状态的唯一事实来源。CI 流水线跑通测试并构建新镜像后，更新配置仓库里的 `image.tag`；集群内的 **Argo CD** 控制器持续拉取 Git 仓库，渲染 Helm Chart 并与集群现网状态比对，完成拉取式同步：

```text Argo CD GitOps 闭环
+-----------+   1. 推送新镜像 & 更新 Git Tag   +------------------+
|  开发者   | ------------------------------> | Git 配置仓库      |
|  / CI     |                                 | (values-lab.yaml)|
+-----------+                                 +------------------+
                                                       |
                                                       | 2. Poll / Webhook 拉取
                                                       v
+-------------------+   4. Apply 消除漂移     +------------------+
| 目标 K8s 集群     | <---------------------- | Argo CD 控制器   |
| (goticket-lab ns) | ----------------------> | (Compare & Sync) |
+-------------------+   3. 观测实际资源与健康  +------------------+
```

先在测试集群安装 Argo CD，并预先创建目标命名空间 `goticket-lab`。本地快速实验时 `spec.project` 可先使用自带的 `default` 项目（生产环境再单独创建只允许指定源仓库和目标命名空间的自定义 `AppProject` 进行权限隔离），并将 `repoURL` 替换为你的真实 Git 仓库地址：

```yaml deploy/argocd/application.yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: goticket-lab
  namespace: argocd
spec:
  project: default # 实验先用 default；生产环境建议新建受限的自定义 AppProject
  source:
    repoURL: https://example.com/your-team/goticket.git
    targetRevision: main
    path: deploy/charts/goticket
    helm:
      valueFiles:
        - values-lab.yaml
  destination:
    server: https://kubernetes.default.svc
    namespace: goticket-lab
```

`Application` 对象自身通常存放在 `argocd` 命名空间，而 `destination.namespace` 才是应用 Pod 真正落地的目标命名空间。如果发现仓库拉取失败，优先核对 `source` 路径与凭证；如果权限被拒绝，则检查所属 `AppProject` 的仓库与命名空间白名单。

## 先手动同步观察 Diff

在测试集群应用上述清单后，先使用手动模式检查 `diff`，确认无误再触发 `sync`。Argo CD 会给出两个正交维度的状态：**`Synced`** 表示集群资源声明与 Git 期望一致，**`Healthy`** 表示工作负载健康检查已就绪。

```sh Argo CD · 手动检查差异与同步
kubectl create namespace goticket-lab --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -f deploy/argocd/application.yaml

# 以下命令要求 argocd CLI 已登录目标 Argo CD 实例
argocd app get goticket-lab
argocd app diff goticket-lab
argocd app sync goticket-lab
argocd app wait goticket-lab --sync --health --timeout 180
```

每次 `sync` 前先看 `diff`，防止由于 release 名或路径变动意外触发删掉线上 Service 等破坏性变更。`argocd app wait` 会同时等待同步完成与工作负载健康，但依然不能替代真实下单接口的业务验收。

## 再评估自动同步（注意 v2 与 v3 语法差异）

在理解手动同步后，可以合并 `syncPolicy.automated` 开启自动同步。**需要注意 Argo CD 版本兼容写法**：在广泛使用的 **Argo CD v2.x** 中，`automated` 对象**不存在 `enabled` 字段**（写 `enabled: true` 会直接报错校验失败），只要声明了 `automated` 块即代表开启自动同步；直到 **Argo CD v3.0+** 才新增了可选的 `enabled` 开关。下面采用 v2.x 与 v3.x 均兼容的标准写法：

```yaml Application · 自动同步兼容片段
spec:
  syncPolicy:
    automated:
      prune: false    # Git 删除资源时，是否自动清理集群中的对应资源
      selfHeal: false # 集群内被人工手工改动时，是否自动还原成 Git 状态
```

`prune` 控制“Git 删文件时集群是否跟着删”，`selfHeal` 控制“有人绕过 Git 用 `kubectl edit` 改集群时是否自动覆写回来”。建议在专用实验命名空间先保持两者为 `false`，手工修改一个无关标签观察 `OutOfSync` 状态变化，再逐步开启验证自动收敛。

## 容易忽略的细节

- 同一组资源只保留一个发布控制者（Argo CD 或人工 `helm upgrade` 二选一）。启用 GitOps 后如需回退版本，务必**在 Git 仓库回滚 `image.tag` 提交**并触发同步，直接在集群执行 `kubectl rollout undo` 会被 `selfHeal` 再次覆盖。
- 每次发布建议同时记录“Git 期望 Commit”和“集群 Pod 实际运行的 `imageID`”，以便发生异常回切时快速核对时间线。

## 官方参考

- [Argo CD · Application 声明规范](https://argo-cd.readthedocs.io/en/stable/user-guide/application-specification/)
- [Argo CD · 自动同步策略（Auto Sync）](https://argo-cd.readthedocs.io/en/stable/user-guide/auto_sync/)
- [Argo CD · Helm 集成配置](https://argo-cd.readthedocs.io/en/stable/user-guide/helm/)
