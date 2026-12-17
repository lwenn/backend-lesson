---
title: Kubernetes 与 GitOps
summary: 编排、弹性伸缩、Helm 与 Argo CD
icon: kube
tone: blue
quiz:
  question: Pod 临时不能接流量，但进程仍可自行恢复，应该让哪种探针失败？
  answers:
  - startupProbe
  - readinessProbe
  - livenessProbe
  correct: B
  explanation: 就绪探针影响端点是否接收流量，存活探针连续失败可能引起重启。
---

从控制面与 Pod 调度出发，穿过 Service/DNS、Ingress 入口与自动证书、探针配置和优雅停机，再掌握 HPA 弹性伸缩、滚动更新与可用性预算，最后用 Helm 打包并通过 Git 与 Argo CD 完成可追溯的发布与回退闭环。
