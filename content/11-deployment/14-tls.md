---
id: '7.3'
title: TLS 与证书签发
summary: 吃透 TLS 握手与证书链信任原理，实战 ACME 协议（Certbot/acme.sh）自动签发续期公网证书，以及 OpenSSL 自建私有 CA 实现服务间 mTLS。
---

## TLS 握手与数字证书链原理

客户端检验证书链、有效期和目标主机名。以常见的 TLS 1.3 握手为例，双方通过临时密钥交换派生会话密钥，服务器用证书关联的私钥证明身份。mTLS 还要求客户端提供证书并由服务端验证。

证书把服务域名与公钥联系起来。站点发出自己的证书和必要的中间证书，客户端用本地信任的根证书验证签发链，再看目标名称是否出现在 SAN 中。即使根可信，如果证书只包含 localhost，访问 127.0.0.1 时仍可能因为没有对应的 IP 项而失败。

## 公网证书自动化签发（ACME 协议）

公网自动化签发需要证明域名控制权。ACME 客户端先向签发机构申请订单，按要求提供指定 HTTP 路径的挑战内容或 DNS TXT 记录。验证成功后提交证书签名请求，安装返回的证书链。续期还要验证入口确实加载了新证书。下面独立演示本地 CA 签发与名称验证，无需申请公网域名。

在本机先用 localhost 练习，给证书写入 subjectAltName。只在 curl 命令里指定练习 CA。进阶可用自己控制的域名与 ACME 自动签发，HTTP-01 需要可达的验证路径，通配符通常用 DNS-01。

```bash ops/cert_issue.sh
# 独立练习目录；临时密钥不要提交到 Git
umask 077
openssl req -x509 -newkey rsa:2048 -days 7 -nodes \
  -keyout ca.key -out ca.crt -subj "/CN=GoTicket-Lab-CA" \
  -addext "basicConstraints=critical,CA:TRUE"
openssl req -newkey rsa:2048 -nodes -keyout server.key \
  -out server.csr -subj "/CN=localhost"
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n' > server.ext
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key \
  -CAcreateserial -out server.crt -days 5 -extfile server.ext
openssl verify -CAfile ca.crt -verify_hostname localhost server.crt
```

## 容易忽略的细节

- Nginx 配置 `ssl_certificate` 时必须填包含中间证书的完整链文件（`fullchain.pem`），若只填叶证书（`cert.pem`），部分移动端与 Go 客户端会因无法回溯根证书而校验失败。
- 新建一个没有中间证书缓存的测试客户端，保持默认验证并使用证书覆盖的域名请求。若只有部分环境失败，先核实入口实际返回了哪些中间证书。替换文件后还要让 Nginx 重新载入配置，再对外检查生效的证书。

## 官方参考

- [TLS 1.3 · RFC 8446](https://www.rfc-editor.org/rfc/rfc8446)
- [ACME · 域名验证](https://letsencrypt.org/docs/challenge-types/)
