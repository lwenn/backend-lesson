---
id: service-dns
title: Service、EndpointSlice 与 DNS
summary: 集群内能解析到 API 名称，请求却始终失败。
---

## Service 类型、CoreDNS 与流量路径

Service 为一组标签匹配的 Pod 提供稳定访问入口。不同场景需要选择不同类型：

| Service 类型 | 分配地址与暴露范围 | 典型用途 |
| --- | --- | --- |
| `ClusterIP` | 仅集群内可访问的虚拟 IP（默认） | 微服务内部调用，如 API 访问数据库或 Worker |
| `NodePort` | 在每个节点开放固定端口（30000–32767） | 本地实验或无云负载均衡器时从节点外部调试 |
| `LoadBalancer` | 自动申请云厂商外部负载均衡器 IP | 生产环境对外暴露 Ingress Controller 或 TCP 服务 |
| `ExternalName` | 不分配虚拟 IP，返回一条 DNS `CNAME` 记录 | 将集群内服务名映射到外部托管域名 |

在集群内部，**CoreDNS** 为每个 Service 自动生成完整域名 `<svc>.<ns>.svc.cluster.local`（例如 `goticket-api-svc.default.svc.cluster.local`）。同一命名空间下的调用方可以直接简写服务名 `goticket-api-svc`；跨命名空间访问时，至少需要写 `<svc>.<ns>`（如 `goticket-api-svc.prod`）。

当客户端 Pod 发起请求时，域名解析与实际报文转发是两条独立链路：

```text Service 流量与解析路径
+------------+   1. DNS 查询: goticket-api-svc   +-----------+
| Client Pod | --------------------------------> |  CoreDNS  |
|            | <-------------------------------- |           |
+------------+   返回虚拟地址 ClusterIP (如 10.96.x.x) +-----------+
      |
      | 2. 请求 ClusterIP:80
      v
+-------------------------------------------------------------+
| kube-proxy (iptables / IPVS) 读取 EndpointSlice 后端列表     |
+-------------------------------------------------------------+
      |                    |                    |
      v (targetPort: 8080) v                    v
  [ Pod-1 ]            [ Pod-2 ]            [ Pod-3 ]
 10.244.0.5:8080      10.244.0.6:8080      10.244.0.7:8080
```

因此，**DNS 解析成功只代表 Service 对象存在**，并不代表后端有可用 Pod，更不代表端口映射正确。`EndpointSlice` 才是连接 Service 与具体 Pod IP 的桥梁：它实时记录所有匹配 `selector` 且处于可用状态的 Pod 地址和目标端口。

## 动手验证：逐层核对并与集群内实测

先从控制面查看 Service 选择器、EndpointSlice 后端列表与 Pod 标签，再启动一个临时调试 Pod 在集群内部直接验证 DNS 解析与 HTTP 连通性：

```sh 排查 Service 与 EndpointSlice
kubectl get svc goticket-api-svc -o yaml
kubectl get endpointslice -l kubernetes.io/service-name=goticket-api-svc -o yaml
kubectl get pods -o wide --show-labels
```

对比 Service 的 `spec.selector` 和 Pod 的 `metadata.labels`。若命名空间或标签拼写不一致，`EndpointSlice` 中的 `endpoints` 会为空，此时连接会直接超时或被拒绝。如果 `EndpointSlice` 已有地址但连接仍失败，重点核对 Service 的 `targetPort` 与容器进程实际监听的端口及绑定地址（`0.0.0.0:8080` 而非仅 `127.0.0.1:8080`）。

接下来用临时容器在集群内部执行 `nslookup` 和 `curl`，把“经过 Service 转发”与“直连某个 Pod IP”做对照测试：

```sh 集群内临时 Pod 实测
# 1. 验证 CoreDNS 能否解析完整域名与短域名
kubectl run dns-test --rm -it --restart=Never --image=busybox:1.36 -- \
  nslookup goticket-api-svc.default.svc.cluster.local

# 2. 通过 Service 访问（替换为自己的命名空间）
kubectl run curl-test --rm -it --restart=Never --image=curlimages/curl:8.7.1 -- \
  curl -i http://goticket-api-svc:80/healthz

# 3. 若 Service 不通，将 <POD_IP> 替换为上面查到的地址，直连 Pod 8080 端口对比
kubectl run curl-pod --rm -it --restart=Never --image=curlimages/curl:8.7.1 -- \
  curl -i http://<POD_IP>:8080/healthz
```

如果直连 `<POD_IP>:8080` 成功而访问 `goticket-api-svc:80` 失败，问题通常出在 Service 的 `selector`、`port/targetPort` 映射或 `EndpointSlice` 尚未就绪；如果直连 Pod 也失败，则优先检查应用容器是否真实监听在 `0.0.0.0:8080`（而非 `127.0.0.1`）。

## 独立练习

Service 对外暴露 `port: 80`，容器内部监听 `0.0.0.0:8080`，但清单误将 `targetPort` 写成了 `8081`。此时在集群内执行 `nslookup goticket-api-svc` 会报错吗？如果 `EndpointSlice` 显示后端列表为空，应当先查哪几项？

## 参考解答

`nslookup` 不会报错，CoreDNS 依然能正常返回 Service 的 `ClusterIP`，但实际请求会被 `kube-proxy` 转发到 Pod 上无人监听的 `8081` 端口，导致 `Connection refused`。若 `EndpointSlice` 为空，优先依次核对：Service 与 Pod 是否位于同一命名空间、`spec.selector` 与 Pod 标签是否完全匹配、以及目标 Pod 是否已经运行并处于可用状态。

## 官方参考

- [Kubernetes · Service 概念](https://kubernetes.io/zh-cn/docs/concepts/services-networking/service/)
- [Kubernetes · Service 与 Pod 的 DNS](https://kubernetes.io/zh-cn/docs/concepts/services-networking/dns-pod-service/)
- [Kubernetes · EndpointSlice](https://kubernetes.io/zh-cn/docs/concepts/services-networking/endpoint-slices/)
