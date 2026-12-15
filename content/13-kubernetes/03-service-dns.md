---
id: service-dns
title: Service、EndpointSlice 与 DNS
summary: 集群内能解析到 API 名称，请求却始终失败。
---

## 逐层检查目标

普通 ClusterIP Service 的 DNS 返回稳定虚拟地址，EndpointSlice 列出候选后端地址和就绪条件。Service 通过选择器找到 Pod，port 与 targetPort 再决定连接落点。

## 动手验证

```sh
kubectl -n goticket get svc ticket-api -o yaml
kubectl -n goticket get endpointslice -l kubernetes.io/service-name=ticket-api -o yaml
kubectl -n goticket get pods --show-labels
```

## 独立练习

Service 暴露 80，容器监听 8080，targetPort 写成 8081。DNS 会报错吗？若端点为空先查什么？

## 参考解答

解析仍可能正常，连接却落到错误端口。端点为空先比对标签和命名空间，再看 readiness。若端点正确而仍失败，检查容器是否只监听回环地址以及网络策略。

## 官方参考

- [kubernetes.io](https://kubernetes.io/docs/concepts/services-networking/service/)
