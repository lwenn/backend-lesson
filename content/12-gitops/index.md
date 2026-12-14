---
title: Helm 与 GitOps 交付
summary: Helm Chart、Argo CD 与版本回退
icon: git
tone: purple
quiz:
  question: Argo CD 显示 Synced，Pod 却拉不到镜像，这两个现象能同时成立吗？
  answers:
    - 不能，同步通过就意味着应用健康
    - 只能是看板刷新慢
    - 可以，资源声明一致与运行健康需要分别检查
  correct: C
  explanation: 查看 Deployment 健康状态、Pod 事件和镜像引用。恢复时还原 Git 中的版本，再验证业务请求。
---

用同一套模板管理多环境，提交镜像变更，演练一次发布和回退。
