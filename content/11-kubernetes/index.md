---
title: Kubernetes 编排
summary: 工作负载、服务发现与弹性伸缩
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

把 Go 服务部署到本地集群，用持续流量检验探针和滚动发布。
