---
id: '8.2'
title: 入口路由与自动证书
summary: 通过 Ingress Controller 管理七层域名路由，并集成 cert-manager 实现集群内全自动签发与续期 HTTPS 证书。
---

## Ingress Controller 与流量链路

Service 为集群内部提供了稳定的四层转发入口，但外部用户通常通过 HTTPS 域名和 URL 路径访问服务。**Ingress** 资源本身只是一组七层路由规则（Host、Path 与后端 Service 的映射），集群中必须部署对应的 **Ingress Controller**（例如 `ingress-nginx`）监听并执行这些规则；新项目也可以选用演进中的 Gateway API（`Gateway` 与 `HTTPRoute`）。

完整的外部请求入口链路如下：

```text Ingress 七层入口链路
[ Internet / 客户端 ]
        |  HTTPS (api.example.com/orders)
        v
[ Ingress Controller (如 ingress-nginx) ]  <--- 读取 TLS Secret 完成 HTTPS 终止
        |  按 Host + Path 匹配规则转发 (HTTP)
        v
[ Service: goticket-api-svc:80 ]
        |  经 EndpointSlice 负载均衡
        v
[ Pod: goticket-api:8080 ]
```

假设 TLS 在入口控制器终止：客户端先通过外部 DNS 到达入口控制器，TLS 握手根据 SNI 主机名选中证书，解密后的 HTTP 请求再按 `Host` 与路径匹配到 `goticket-api-svc:80`，最终经就绪端点抵达 Pod 的 `8080` 端口。仅提交 `Ingress` YAML 并不会自动安装控制器。

## 在 kind 集群安装 ingress-nginx

在本地 `kind` 集群中测试 Ingress，需在创建集群时通过 `extraPortMappings` 将宿主机的 80/443 端口映射到控制节点（或使用 `kubectl port-forward` 转发到 `ingress-nginx-controller` Service），再安装官方适配 `kind` 的 `ingress-nginx` 清单：

```sh kind 环境部署 ingress-nginx
# 若此前集群未映射 80/443，可直接转发 controller 端口验证
kubectl apply -f https://raw.githubusercontent.com/kubernetes/ingress-nginx/main/deploy/static/provider/kind/deploy.yaml
kubectl wait --namespace ingress-nginx \
  --for=condition=ready pod \
  --selector=app.kubernetes.io/component=controller \
  --timeout=120s
```

控制器就绪后，如果本地没有公网端口映射，可以用 `kubectl -n ingress-nginx port-forward svc/ingress-nginx-controller 18080:80` 把入口暴露到本机，再执行 `curl -i -H "Host: api.example.com" http://127.0.0.1:18080/healthz` 测试七层路由匹配。

## 配置 ClusterIssuer 与 Ingress 自动 HTTPS

集群内自动签发和续期证书通常交由 **cert-manager** 负责。先部署 cert-manager，再创建一个 `ClusterIssuer`（群集级签发器）指向 Let's Encrypt 测试环境（Staging，避免调试阶段触发正式速率限制）：

```yaml k8s/cluster-issuer.yaml
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: letsencrypt-staging
spec:
  acme:
    server: https://acme-staging-v02.api.letsencrypt.org/directory
    email: ops@example.com
    privateKeySecretRef:
      name: letsencrypt-staging-account-key
    solvers:
      - http01:
          ingress:
            ingressClassName: nginx
```

随后在 `Ingress` 清单中通过注解关联该签发器。`cert-manager` 会自动创建临时挑战路由完成域名所有权验证，并将签发好的证书与私钥写入同一命名空间下的 `goticket-api-tls-secret`；`ingress-nginx` 读取该 `Secret` 后即可对外提供 HTTPS 服务。

```yaml k8s/ingress-tls.yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: goticket-api-ingress
  annotations:
    cert-manager.io/cluster-issuer: "letsencrypt-staging" # 自动触发证书签发与续期
spec:
  ingressClassName: nginx
  tls:
    - hosts:
        - api.example.com
      secretName: goticket-api-tls-secret
  rules:
    - host: api.example.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: goticket-api-svc
                port:
                  number: 80
```

## 容易忽略的细节

- ACME `http01` 验证需要 Let's Encrypt 服务器从公网访问 `http://你的域名/.well-known/acme-challenge/...`。本地 `kind` 集群没有公网域名与可达 IP 时，证书会停留在 `Challenge` 等待状态，应先用 `port-forward` 验证 HTTP 路由，到拥有公网域名的测试集群再完整验证签发流程。
- 排障时注意分层对比：直接 `port-forward` 到 `goticket-api-svc` 成功只说明应用与 Service 正常；把端口转发到 `ingress-nginx-controller` 并显式带上 `-H "Host: ..."` 请求，才能真正走过 `Ingress` 规则，区分“入口未匹配（404）”与“后端不可达（502/503）”。

## 官方参考

- [Kubernetes · Ingress 概念](https://kubernetes.io/zh-cn/docs/concepts/services-networking/ingress/)
- [Kubernetes · ingress-nginx Kind 部署指南](https://kubernetes.github.io/ingress-nginx/deploy/#kind)
- [cert-manager · ACME 与 ClusterIssuer 配置](https://cert-manager.io/docs/configuration/acme/)
