---
id: '8.2'
title: 入口路由与自动证书
summary: 通过 Ingress Controller 管理七层域名路由，并集成 cert-manager 实现集群内全自动签发与续期 HTTPS 证书。
---

## Ingress 与 cert-manager 自动化 HTTPS

Service 通过一组端点提供稳定访问入口。Ingress 需要集群中有处理相应 IngressClass 的控制器。下例要预先安装 cert-manager 并配置 Staging ClusterIssuer，域名和 ingressClassName 按自己环境替换。新项目也可用 Gateway API 的 Gateway 与 HTTPRoute 进行配置。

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

## 官方参考

- [Kubernetes · Ingress](https://kubernetes.io/docs/concepts/services-networking/ingress/)
