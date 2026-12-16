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

声明三个 API 副本后，沿着调度、容器启动、就绪检查和流量转发验证它们何时真正可用。观察一次带流量的滚动更新，再用 Helm 管理环境差异，通过 Git 和 Argo CD 追踪发布与回退。
