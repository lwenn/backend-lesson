---
id: '7.4'
title: 打包镜像并接入 HTTPS
isMilestone: true
milestoneBadge: 实战 M6
summary: 把 GoTicket 服务打包成镜像，配置 Nginx 反向代理、WebSocket 升级与 TLS。
---

## 准备与目标

1. 为 API、Worker 和网关分别指定对应的 cmd 入口，构建非 root 镜像，记录体积与运行用户。
2. **Nginx 反向代理与限流**：配置 `/api/` 转发至 API 服务（开启 `upstream keepalive` 与 IP 限流），配置 `/ws` 转发至 WebSocket 网关（透传 `Upgrade` 与 `Connection` 头）。
3. 本地使用上一节证书，把示例的域名替换为 localhost、证书和私钥路径改为实际路径，监听可改为 127.0.0.1:8443。拥有域名时再练习 ACME 续期。

先绕过代理，在本地分别验证 API 和网关进程。确认 API 的健康检查路径、网关的握手路径和两个监听端口。再接入 Nginx，逐项比较经过代理后的状态码与后端日志。若代理也运行在容器中，示例中的回环地址要改成同网络的服务名和对应端口。

## 核心配置：Nginx API + WebSocket 代理配置

在 Nginx 中同时代理普通 HTTP 接口与 WebSocket 长连接网关：

```nginx deploy/nginx/goticket.conf
limit_req_zone $binary_remote_addr zone=ticket_limit:10m rate=20r/s;

upstream goticket_api {
    server 127.0.0.1:8080;
    keepalive 64;
}

upstream goticket_gw {
    server 127.0.0.1:8081;
}

server {
    listen 443 ssl http2;
    server_name ticket.example.com;

    ssl_certificate     /etc/letsencrypt/live/ticket.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/ticket.example.com/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;

    location /api/ {
        limit_req zone=ticket_limit burst=40 nodelay;
        proxy_pass http://goticket_api;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }

    location /ws {
        proxy_pass http://goticket_gw;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 120s;
    }
}
```

普通请求在响应完成后可以继续复用上游连接。WebSocket 使用 HTTP/1.1 升级时，代理需要显式转发 Upgrade 和 Connection。握手成功应返回 101。若出现 404，先核对 /ws 的路径转发。若能握手却总在固定的空闲时间后断开，比较心跳间隔与各层读取超时。

## 验收清单

- [ ] 三个入口可构建并能以非 root 用户运行。 <!-- id:c7_4_1 -->
- [ ] Nginx 代理、限流与 WebSocket 协议升级生效。 <!-- id:c7_4_2 -->
- [ ] 通过指定练习 CA 访问 HTTPS 接口，验证证书主机名与推送连通性。 <!-- id:c7_4_3 -->

## 官方参考

- [Docker · 启动与依赖](https://docs.docker.com/compose/how-tos/startup-order/)
