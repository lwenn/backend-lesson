---
id: tls-handshake
title: TLS 握手与服务身份
summary: 内部服务迁移到新 IP，证书未过期却出现主机名不匹配。
---

## 两个独立检查

TCP 只能说明某个地址有进程接收连接。要把连接与预期服务身份绑定，客户端在 TLS 握手中发送支持的版本、密钥协商参数和目标主机名。服务端选择参数，提供证书链，并用私钥对握手信息签名。客户端核实证书有效期、签发关系和名称，验证签名后双方用协商出的密钥保护后续数据。

连接地址、证书名称和应用协议承担不同职责。使用 127.0.0.1 连接本地代理时，服务名称仍可为 tickets.local。ALPN 让双方在握手期间选出 h2 或 http/1.1，后续才知道如何解释解密出的字节。

客户端验证证书能否沿中间证书到达受信根，再核对请求主机名与 SAN。SNI 帮助多域名服务选择证书，ALPN 协商应用协议。TLS 1.3 在握手中导出双方共享的流量密钥。

## 动手验证

```sh
# 仅对自己配置了 TLS 的本地域名执行
openssl s_client -connect 127.0.0.1:8443 -servername tickets.local -verify_hostname tickets.local -verify_return_error -CAfile local-ca.pem -alpn h2,http/1.1 </dev/null
```

需要预先启动本地 TLS 服务，端口与证书按实际环境替换。local-ca.pem 是签发本地服务证书的可信 CA 公共证书。先看验证返回码，再看协商出的 ALPN。若证书链可信但名称不匹配，核对证书的 Subject Alternative Name 与目标域名。若无法建立信任链，检查根证书和服务端发送的中间证书。

## 独立练习

证书只有 tickets.local，客户端直连 IP 后失败。如何同时固定目标地址、保留域名验证？

## 参考解答

保留 URL 中的服务域名，用本地解析记录或 curl --resolve 定向到目标 IP，并指定可信 CA。检查协商结果和返回链，禁止用关闭验证作为修复。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/crypto/tls)
