---
id: '7.3'
title: TLS 与证书签发
summary: 吃透 TLS 握手与证书链信任原理，实战 ACME 协议（Certbot/Caddy）自动签发续期公网证书，以及 OpenSSL 自建私有 CA 实现服务间 mTLS。
---

## TLS 握手与数字证书链原理

前面在网络模块学过[TLS 握手与服务身份](#read/tls-handshake)：客户端连接服务端时，会校验**证书链信任关系、有效期与目标主机名（SAN）**。以 TLS 1.3 握手为例，双方通过临时密钥交换派生会话密钥，服务器用证书关联的私钥对握手摘要签名以证明身份。若是双向认证（**mTLS**），服务端还会反过来要求客户端出示证书并验证其签发链。

证书把服务域名与公钥绑定在一起。Nginx 发送服务端叶证书时必须附带中间证书，客户端用本地根证书库回溯验证整条信任链，再核对请求域名（或 IP）是否出现在 SAN（Subject Alternative Name）扩展中。即使根证书已加入信任，若证书 SAN 只写了 `localhost`，客户端直接访问 `127.0.0.1` 仍会因主机名不匹配而失败。

## 公网证书自动化签发（ACME 协议）

公网 HTTPS 证书通常通过 **ACME 协议**向 Let's Encrypt 等机构自动申请与续期（有效期 90 天，工具在剩余 30 天内自动续期）。常见有两种域名控制权验证方式：

| ACME 挑战类型 | 验证机制 | 适用场景 | 限制与注意事项 |
| --- | --- | --- | --- |
| **HTTP-01** | CA 请求 `http://<域名>/.well-known/acme-challenge/<token>` | 单域名或少量明确域名，已有公网 80 端口入口 | 公网 `80` 端口必须可达；**不支持泛域名**（`*.example.com`） |
| **DNS-01** | 通过云厂商 DNS API 自动添加 `_acme-challenge.<域名>` TXT 记录 | **泛域名证书**、无公网 80 端口的内网服务 | 需要配置 DNS 服务商 API 密钥（如 Certbot DNS 插件或 acme.sh） |

使用 **Certbot** 为 Nginx 签发并启用定时续期，或直接使用内置 ACME 的 **Caddy** 自动管理证书：

```sh 公网主机使用 Certbot（HTTP-01）或 Caddy 自动签发
# 方式 A：Certbot 自动配置 Nginx 证书并测试自动续期（需公网域名已解析到本机 80 端口）
sudo certbot --nginx -d api.example.com
sudo certbot renew --dry-run

# 方式 B：Caddy 仅需 3 行 Caddyfile 即可自动签发、续期并反代到 Go API
# /etc/caddy/Caddyfile:
# api.example.com {
#     reverse_proxy 127.0.0.1:8080
# }
```

## 自建私有 CA 与服务间 mTLS 实战

在本地实验环境或内部微服务互访时，不需要申请公网域名，可以用 OpenSSL 自建私有 CA，同时签发服务端证书和客户端证书（mTLS 双向认证）：

```bash ops/cert_issue.sh
# 独立练习目录；私钥仅限本机，禁止提交到 Git
umask 077

# 1. 生成私有根 CA 证书
openssl req -x509 -newkey rsa:2048 -days 30 -nodes \
  -keyout ca.key -out ca.crt -subj "/CN=GoTicket-Lab-CA" \
  -addext "basicConstraints=critical,CA:TRUE"

# 2. 签发服务端证书（写入 SAN 与 serverAuth 扩展）
openssl req -newkey rsa:2048 -nodes -keyout server.key \
  -out server.csr -subj "/CN=localhost"
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n' > server.ext
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key \
  -CAcreateserial -out server.crt -days 15 -extfile server.ext

# 3. 签发客户端证书（用于 mTLS 双向认证，写入 clientAuth 扩展）
openssl req -newkey rsa:2048 -nodes -keyout client.key \
  -out client.csr -subj "/CN=goticket-internal-caller"
printf 'extendedKeyUsage=clientAuth\n' > client.ext
openssl x509 -req -in client.csr -CA ca.crt -CAkey ca.key \
  -CAcreateserial -out client.crt -days 15 -extfile client.ext

# 4. 校验服务端证书链与主机名
openssl verify -CAfile ca.crt -verify_hostname localhost server.crt
```

若要在 Nginx 上为内部管理接口或网关开启 mTLS 双向校验，只需要在 `server` 块中配置验证客户端证书的 CA 并开启强制校验：

```nginx Nginx 开启 mTLS 双向认证片段
server {
    listen 8443 ssl;
    server_name localhost;

    ssl_certificate     /etc/nginx/certs/server.crt;
    ssl_certificate_key /etc/nginx/certs/server.key;

    # mTLS 关键配置：指定信任的客户端 CA 并强制验证客户端证书
    ssl_client_certificate /etc/nginx/certs/ca.crt;
    ssl_verify_client      on;

    location /internal/ {
        proxy_pass http://goticket_api;
    }
}
```

验证 mTLS 时，不带客户端证书请求 `curl --cacert ca.crt https://localhost:8443/internal/` 会被 Nginx 拒绝（返回 `400 No required SSL certificate was sent`）；携带 `--cert client.crt --key client.key` 后即可正常通过。

## 容易忽略的细节

- Nginx 配置 `ssl_certificate` 时必须填写包含中间证书的完整链文件（`fullchain.pem`），若只填叶证书（`cert.pem`），浏览器可能靠缓存蒙混过关，Go 客户端或移动端却会因无法回溯根证书而校验失败。
- 证书自动续期后，必须确保配置了 reload 钩子（如 `certbot --deploy-hook "nginx -s reload"`），否则进程内存里缓存的仍是过期旧证书。

## 官方参考

- [IETF · TLS 1.3 协议规范 RFC 8446](https://www.rfc-editor.org/rfc/rfc8446)
- [Let's Encrypt · ACME 域名验证挑战类型](https://letsencrypt.org/docs/challenge-types/)
- [Nginx · SSL 与 mTLS 客户端验证配置](https://nginx.org/en/docs/http/ngx_http_ssl_module.html)
