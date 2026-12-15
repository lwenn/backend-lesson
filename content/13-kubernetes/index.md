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

把 Go 服务部署到本地集群，用持续流量检验探针和滚动发布，再通过 Helm 管理配置，在 Git 中演练一次可追溯的回退。
