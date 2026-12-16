---
id: '7.2'
title: Nginx 核心架构与负载均衡
summary: 编写生产级 Nginx 反向代理、七层负载均衡、连接池复用与 IP 限流配置。
---

##  Nginx 反向代理与限流配置

Nginx 采用 Master-Worker 多进程 + epoll 事件驱动模型，作为公网流量入口负责 **TLS 卸载、七层负载均衡、静态资源缓存与网关层 IP 限流**。注意配置 `upstream keepalive` 复用 Nginx 到后端 Go 服务的长连接。

```nginx /etc/nginx/conf.d/api.conf
# 定义网关层 IP 限流区：单 IP 每秒 20 次请求，内存区 10MB
limit_req_zone $binary_remote_addr zone=api_limit:10m rate=20r/s;

upstream go_backend {
    least_conn; # 最少连接数负载均衡算法
    server 10.0.1.11:8080 max_fails=3 fail_timeout=15s;
    server 10.0.1.12:8080 max_fails=3 fail_timeout=15s;
    keepalive 64; # 保持到后端的长连接池
}

server {
    listen 443 ssl http2;
    server_name api.example.com;

    ssl_certificate     /etc/letsencrypt/live/api.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.example.com/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;

    location /api/ {
        limit_req zone=api_limit burst=40 nodelay;

        proxy_pass http://go_backend;
        proxy_http_version 1.1;
        proxy_set_header Connection ""; # 配合 upstream keepalive 必配
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_connect_timeout 3s;
        proxy_read_timeout 30s;
    }
}
```

主进程读取配置并管理工作进程。工作进程接受连接、匹配 location、选择上游并转发请求。客户端到代理、代理到上游是两段不同连接。least_conn 在可选上游中考虑活动连接数，keepalive 64 表示每个工作进程可缓存的空闲上游连接数，不能当成全局并发上限。

限流区按来源地址维护请求速率。burst 允许短时间超出平稳速率，nodelay 让许可范围内的突发请求立即通过。超额请求默认可能得到 503，若约定为 429，需在对应作用域设置 `limit_req_status 429;`。代理前还有可信负载均衡器时，要先核对实际用于限流的地址。

## 容易忽略的细节

- 显式配置 HTTP 版本与 Connection，确保适用于所用的 Nginx 版本。WebSocket 升级与普通 HTTP 请求需要不同的头部处理。
- Connection 描述的是一段连接上的选项。代理接收请求后，会另建或复用一条上游连接。客户端发来的升级意图需要代理显式传给上游。验证 WebSocket 路径时查看是否返回 101，再检查后续消息能否双向传递。

## 官方参考

- [TLS 1.3 · RFC 8446](https://www.rfc-editor.org/rfc/rfc8446)
- [ACME · 域名验证](https://letsencrypt.org/docs/challenge-types/)
