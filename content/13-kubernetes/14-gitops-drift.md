---
id: gitops-drift
title: 同步、健康与回退的三条证据
summary: Argo CD 显示 Synced，Pod 却拉不到镜像。两个现象能同时成立吗？
---

## 比较对象不同

同步状态比较期望清单与实际资源，健康状态观察控制器是否达到运行目标，业务验证确认服务行为。同步成功不代表镜像存在，更不能证明一次订单能成功提交。

## 动手验证

```sh
kubectl -n goticket rollout status deployment/ticket-api --timeout=60s
kubectl -n goticket get events --sort-by=.lastTimestamp
kubectl -n goticket get pods -o wide
```

## 独立练习

自动校正已开启，值班人员只在集群手工改回旧镜像会怎样？如何保留可复核的恢复证据？

## 参考解答

控制器可能把手工修改覆盖。还原声明仓库中的版本，核对 Git 修订、实际镜像摘要、就绪数和一次带测试身份的业务请求。数据库兼容性应在回退前确认。

## 官方参考

- [argo-cd.readthedocs.io](https://argo-cd.readthedocs.io/en/stable/user-guide/auto_sync/)
