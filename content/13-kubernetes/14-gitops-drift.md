---
id: gitops-drift
title: 同步、健康与回退的三条证据
summary: Argo CD 显示 Synced，Pod 却拉不到镜像。两个现象能同时成立吗？
---

## 比较对象不同

同步状态比较期望清单与实际资源，健康状态观察控制器是否达到运行目标，业务验证确认服务行为。同步成功不代表镜像存在，更不能证明一次订单能成功提交。

假设期望清单已经把镜像改为 lab-v2，集群中 Deployment 的 spec 也确实写入了 lab-v2。对比时两边相同，应用显示 Synced。节点随后才尝试拉取镜像，若仓库没有这个标签，Pod 就可能处于 ImagePullBackOff，健康检查无法通过。此时旧副本仍可能在响应请求。

## 动手验证

沿用上一节 Application 名作为 Helm release 名，资源模板会生成 goticket-lab-api。若自定义了 releaseName，请按实际渲染出的名称查询。

```sh
kubectl -n goticket-lab rollout status deployment/goticket-lab-api --timeout=60s
kubectl -n goticket-lab get events --sort-by=.lastTimestamp
kubectl -n goticket-lab get pods -o wide
```

先核实 Application 的目标修订，再看本次发布卡在哪个副本。按时间排列的事件能显示拉取失败或调度失败。最后核对 Pod 实际 imageID，以及从测试流量中观察到的版本。即使请求返回 200，也需要排除它一直来自旧副本的情况。

## 独立练习

自动校正已开启，值班人员只在集群手工改回旧镜像会怎样？如何保留可复核的恢复证据？

## 参考解答

控制器可能把手工修改覆盖。还原声明仓库中的版本，核对 Git 修订、实际镜像摘要、就绪数和一次带测试身份的业务请求。数据库兼容性应在回退前确认。

## 官方参考

- [argo-cd.readthedocs.io](https://argo-cd.readthedocs.io/en/stable/user-guide/auto_sync/)
