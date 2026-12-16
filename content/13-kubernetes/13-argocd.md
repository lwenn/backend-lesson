---
id: argo
title: Argo CD 与 GitOps 同步
summary: 把配置仓库当作期望状态。CI 负责测试和构建，Argo CD 负责比较、同步和报告健康状态。
---

## 声明一个可审查的 Application

先在测试集群安装 Argo CD，创建或选择仅允许测试仓库与目标命名空间的 AppProject。用实际 Git URL 替换占位符，确保 Chart 已提交到 main、控制器有读取权限，目标命名空间 goticket-lab 已创建。

```yaml deploy/argocd/application.yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: goticket-lab
  namespace: argocd
spec:
  project: goticket-lab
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

Argo CD 持续比较 Git 声明和目标集群里的资源。Application 记录从哪里获取模板、按什么配置渲染、向哪个集群和命名空间交付。它自身通常位于 argocd 命名空间，destination.namespace 才是应用部署的位置。若仓库访问失败，先检查源配置，若权限拒绝则检查项目范围。

## 先手动同步

在测试环境应用清单后，检查 Diff。Argo CD 用 Helm 渲染资源，由控制器负责同步。Synced 表示配置符合期望，Healthy 表示健康检查通过。配置一致时容器仍可能启动失败。

```sh Argo CD · 手动同步
kubectl apply -f deploy/argocd/application.yaml
# 以下命令要求 argocd CLI 已连接到你的测试实例
argocd app get goticket-lab
argocd app diff goticket-lab
argocd app sync goticket-lab
argocd app wait goticket-lab --sync --health --timeout 180
```

先用 diff 检查本次预计创建和修改的对象，再 sync 提交变更。wait 同时检查同步与健康，仍需用真实业务路径做最后验证。若变更中出现未计划移除的 Service，应先追查模板条件与 release 名，再决定是否继续。

## 再评估自动同步

需要实验自动同步时，合并下面字段到 Application 的 spec。selfHeal 控制集群内手动漂移的纠正，prune 控制 Git 中删除资源后的清理。先保持两项关闭，理解差异后再在专用环境开启。

```yaml Application · 可选片段
spec:
  syncPolicy:
    automated:
      enabled: true
      selfHeal: false
      prune: false
```

selfHeal 影响集群内手工改动是否被自动纠正，prune 影响已经从期望清单中删除的资源是否会被自动清理。两者效果不同。可以在独立练习命名空间先修改一个无关标签，观察同步状态，再测试配置仓库提交后是否自动部署。

## 容易忽略的细节

- 同一组资源使用一个发布控制者。GitOps 回退时把 Git 中镜像版本恢复到已验证值，再同步。单独回退集群可能被后续同步覆盖。
- 把集群中正在运行的镜像摘要和控制器最近成功同步的 Git 提交一起记录。若手动恢复旧版本后又自动切回，就能根据同步时间线确定是哪次期望状态覆盖了现场修改。

## 官方参考

- [Argo CD · Application](https://argo-cd.readthedocs.io/en/stable/user-guide/application-specification/)
- [自动同步](https://argo-cd.readthedocs.io/en/stable/user-guide/auto_sync/)
- [Helm 集成](https://argo-cd.readthedocs.io/en/stable/user-guide/helm/)
