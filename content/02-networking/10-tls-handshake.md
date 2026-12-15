---
id: tls-handshake
title: TLS 握手与服务身份
summary: 内部服务迁移到新 IP，证书未过期却出现主机名不匹配。
---

## 两个独立检查

客户端验证证书能否沿中间证书到达受信根，再核对请求主机名与 SAN。SNI 帮助多域名服务选择证书，ALPN 协商应用协议。TLS 1.3 在握手中导出双方共享的流量密钥。

## 动手验证

```sh
# 仅对自己配置了 TLS 的本地域名执行
openssl s_client -connect 127.0.0.1:8443 -servername tickets.local -verify_hostname tickets.local -verify_return_error -CAfile local-ca.pem -alpn h2,http/1.1 </dev/null
```

## 独立练习

证书只有 tickets.local，客户端直连 IP 后失败。如何同时固定目标地址、保留域名验证？

## 参考解答

保留 URL 中的服务域名，用本地解析记录或 curl --resolve 定向到目标 IP，并指定可信 CA。检查协商结果和返回链，禁止用关闭验证作为修复。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/crypto/tls)
