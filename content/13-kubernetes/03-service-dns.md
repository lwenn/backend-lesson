---
id: service-dns
title: Service、EndpointSlice 与 DNS
summary: 集群内能解析到 API 名称，请求却始终失败。
---

## 逐层检查目标

普通 ClusterIP Service 的 DNS 返回稳定虚拟地址，EndpointSlice 列出候选后端地址和就绪条件。Service 通过选择器找到 Pod，port 与 targetPort 再决定连接落点。

以上一份清单为例，同一命名空间内的调用方可用 goticket-api-svc 访问端口 80。DNS 解析通常得到 Service 的虚拟 IP。转发组件再根据就绪端点选中一个 Pod，最终向它的 8080 端口发送数据。这几个步骤分别依赖名称、标签和端口配置，任何一处都可能单独出错。

## 动手验证

```sh
kubectl get svc goticket-api-svc -o yaml
kubectl get endpointslice -l kubernetes.io/service-name=goticket-api-svc -o yaml
kubectl get pods --show-labels
```

先从 Service 找到 selector，再对照 Pod 的 labels。检查 EndpointSlice 中的 addresses、ports 和 conditions.ready。若标签一致却没有就绪地址，用 describe pod 查看探针事件。如果端口写错，EndpointSlice 仍可能列出看似健康的地址，所以还要确认进程真实监听的端口。

若要定位一次失败，先用相同测试客户端直接访问就绪 Pod 的 8080，再访问 Service 的 80。前者成功、后者失败时，优先核对端口映射与转发路径。若前者也失败，应先排查应用监听和 Pod 之间的网络可达性。

## 独立练习

Service 暴露 80，容器监听 8080，targetPort 写成 8081。DNS 会报错吗？若端点为空先查什么？

## 参考解答

解析仍可能正常，连接却落到错误端口。端点为空先比对标签和命名空间，再看 readiness。若端点正确而仍失败，检查容器是否只监听回环地址以及网络策略。

## 官方参考

- [kubernetes.io](https://kubernetes.io/docs/concepts/services-networking/service/)
