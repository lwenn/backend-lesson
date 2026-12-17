---
id: '7.2'
title: Nginx 核心架构与负载均衡
summary: 编写生产级 Nginx 反向代理、七层负载均衡、连接池复用与 IP 限流配置。
---

## Nginx 反向代理与限流配置

Nginx 采用 Master-Worker 多进程 + `epoll` 事件驱动模型，作为应用流量的统一入口负责**七层负载均衡、连接复用、静态资源缓存与网关层 IP 限流**（TLS 证书与 HTTPS 卸载将在后两节接入）。注意配合 `upstream keepalive` 复用 Nginx 到后端 Go 服务的长连接，避免高并发下频繁握手耗尽本地临时端口。

```nginx /etc/nginx/conf.d/api.conf
# 定义网关层 IP 限流区：单 IP 每秒 20 次请求，状态表内存 10MB
limit_req_zone $binary_remote_addr zone=api_limit:10m rate=20r/s;

upstream goticket_api {
    least_conn; # 最少连接数负载均衡算法
    server 10.0.1.11:8080 max_fails=3 fail_timeout=15s;
    server 10.0.1.12:8080 max_fails=3 fail_timeout=15s;
    keepalive 64; # 每个 Worker 进程缓存的空闲上游长连接数
}

server {
    listen 80;
    server_name api.example.com;

    location /api/ {
        limit_req zone=api_limit burst=40 nodelay;
        limit_req_status 429; # 超限时返回 429 Too Many Requests（默认是 503）

        proxy_pass http://goticket_api; # 注意末尾无斜杠，完整保留 /api/... 路径
        proxy_http_version 1.1;
        proxy_set_header Connection ""; # 清空客户端 Connection，配合 upstream keepalive 必配
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_connect_timeout 3s;
        proxy_read_timeout 30s;
    }
}
```

主进程读取并校验配置（`nginx -t`）后管理多个工作进程。工作进程接收连接、匹配 `location`、按 `least_conn` 选择活动连接最少的上游实例并转发请求。**客户端到 Nginx、Nginx 到上游 Go API 是两段完全独立的 TCP 连接**；`keepalive 64` 表示**每个 Worker 进程**最多缓存 64 条空闲上游连接，而不是全局并发上限。

限流区按客户端地址维护令牌桶速率：`burst=40` 允许短时突发排队，`nodelay` 让额度内的突发请求立即通过而不人为延迟；超额请求默认返回 `503`，显式加上 `limit_req_status 429;` 后更符合 API 网关语义。若 Nginx 前方还有云厂商负载均衡器（SLB/ALB），直接取 `$binary_remote_addr` 会拿到负载均衡器的内网 IP，此时需先配置 `set_real_ip_from` 与 `real_ip_header X-Forwarded-For` 再限流。

## 容易忽略的细节：`proxy_pass` 末尾斜杠陷阱

| 配置写法 | 客户端请求路径 | 转发给 Go API 的实际 URI | 常见后果 |
| --- | --- | --- | --- |
| `proxy_pass http://goticket_api;`（无 URI/无斜杠） | `/api/orders/42` | `/api/orders/42`（原样透传） | 与后端 `/api/...` 路由一致，推荐 |
| `proxy_pass http://goticket_api/;`（带末尾 `/`） | `/api/orders/42` | `/orders/42`（剥离了匹配的 `/api/`） | 若 Go 路由注册的是 `/api/orders/:id`，会直接报 `404` |

此外，在本地或测试主机修改配置后，先执行 `sudo nginx -t` 检查语法，再执行 `sudo nginx -s reload` 平滑重载配置（Master 进程平滑拉起新 Worker，旧 Worker 处理完手头请求后退出）。

## 官方参考

- [Nginx · proxy 反向代理模块](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)
- [Nginx · upstream 负载均衡与长连接](https://nginx.org/en/docs/http/ngx_http_upstream_module.html)
- [Nginx · limit_req 请求限流模块](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html)
