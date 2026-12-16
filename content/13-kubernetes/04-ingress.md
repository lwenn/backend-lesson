---
id: '8.2'
title: 入口路由与自动证书
summary: 通过 Ingress Controller 管理七层域名路由，并集成 cert-manager 实现集群内全自动签发与续期 HTTPS 证书。
---

## Ingress 与 cert-manager 自动化 HTTPS

Service 通过一组端点提供稳定访问入口。Ingress 需要集群中有处理相应 IngressClass 的控制器。下例要预先安装 cert-manager 并配置 Staging ClusterIssuer，域名和 ingressClassName 按自己环境替换。新项目也可用 Gateway API 的 Gateway 与 HTTPRoute 进行配置。

假设 TLS 在入口控制器终止。访问者先通过外部 DNS 到达入口，TLS 握手根据主机名选证书，随后入口按 HTTP Host 和路径查找规则。示例匹配到 Service 的 80 端口，再通过就绪端点访问 Pod 的 8080。只提交 Ingress 对象并不会自动安装执行这些步骤的控制器。

cert-manager 读取签发者与 tls 配置，向指定机构申请证书并把结果写入同一命名空间里的 Secret。入口控制器读取该 Secret 才能提供对应证书。若 HTTPS 握手失败，先看 Certificate 及挑战状态。若证书正确但收到 503，转去检查后端 Service 和端点。示例域名不可直接用于验证，需换成自己控制的测试域名。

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

- 没有公网域名时，先用 port-forward 验证服务与路径路由。测试证书不会被浏览器默认信任。正式签发前再验证 DNS 与挑战流程。
- 若直接转发到 Service 后接口正常，只能说明应用能响应。再把端口转发到入口控制器，带上规则中指定的 Host 和路径。第二步才经过入口规则，可以区分后端无响应和入口未匹配。

## 官方参考

- [Kubernetes · Ingress](https://kubernetes.io/docs/concepts/services-networking/ingress/)
