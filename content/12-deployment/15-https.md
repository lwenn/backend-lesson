---
id: '7.4'
title: 打包镜像并接入 HTTPS
isMilestone: true
milestoneBadge: 实战 M6
summary: 把 GoTicket 服务打包成镜像，配置 Nginx 反向代理、WebSocket 升级与 TLS。
---

## 准备与目标

1. **构建三个非 root 服务镜像**：在项目根目录用多阶段 Dockerfile 分别构建 API（`./cmd/api`）、Worker（`./cmd/worker`）和网关（`./cmd/gateway`）三个入口（可通过 `--build-arg ENTRY=./cmd/api` 复用同一份 Dockerfile），确认以纯数字 UID（如 `65532`）非 root 运行并记录镜像体积。
2. **Nginx 反向代理、限流与 WebSocket 升级**：配置 `/api/` 转发至 `goticket_api`（开启 `upstream keepalive`、网关层 IP 限流与 `429` 状态码，并补齐 `Host`/`X-Forwarded-Proto`/超时头），配置 `/ws` 转发至 `goticket_gw`（透传 `Upgrade` 与 `Connection` 头）。
3. **接入 TLS 证书并端到端验证**：本地直接使用上一节签发的 `server.crt` / `server.key`，把示例中的 `server_name` 替换为 `localhost`、监听端口可按需改为 `127.0.0.1:8443`；拥有公网域名时再切换为 ACME 证书路径。

动手接入代理前，先绕过 Nginx 直接验证 Go API 的健康检查接口与 WebSocket 网关的握手端口；接入后再通过 Nginx 比对状态码与后端访问日志。若 Nginx 也运行在 Docker Compose 容器中，配置里的 `127.0.0.1:8080` 要改为同一网桥内的服务名 `api:8080` 与 `gateway:8081`。

## 核心配置：Nginx HTTPS + API 限流 + WebSocket 代理

注意 Nginx 1.25.1 及以上版本已弃用单行 `listen 443 ssl http2;` 写法，应使用独立的 **`http2 on;`** 指令：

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
    listen 443 ssl;
    http2 on;
    server_name localhost;

    ssl_certificate     /etc/nginx/certs/server.crt; # 生产环境填 fullchain.pem
    ssl_certificate_key /etc/nginx/certs/server.key; # 生产环境填 privkey.pem
    ssl_protocols       TLSv1.2 TLSv1.3;

    location /api/ {
        limit_req zone=ticket_limit burst=40 nodelay;
        limit_req_status 429;

        proxy_pass http://goticket_api;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_connect_timeout 3s;
        proxy_read_timeout 30s;
    }

    location /ws {
        proxy_pass http://goticket_gw;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }
}
```

普通 API 请求响应后连接会归还给 `keepalive` 池复用；WebSocket 则基于 HTTP/1.1 协议升级（`101 Switching Protocols`），因此 `/ws` 必须显式透传 `Upgrade` 与 `Connection "upgrade"`，并保持较长的 `proxy_read_timeout`。

## 端到端验证命令

镜像构建完成后，用以下命令依次验证证书校验、限流返回 `429` 与 `wss://` 推送握手（若 Nginx 监听 `8443`，将下方 URL 中的 `443` 默认端口替换为 `:8443`）：

```sh 验证 HTTPS 证书、429 限流与 WSS 握手
# 1. 多入口构建示例（在 Dockerfile 中声明 ARG ENTRY=./cmd/api）
docker build --build-arg ENTRY=./cmd/api -t goticket-api:lab .
docker build --build-arg ENTRY=./cmd/worker -t goticket-worker:lab .
docker build --build-arg ENTRY=./cmd/gateway -t goticket-gw:lab .

# 2. 使用上一节签发的私有 CA 校验 HTTPS 与主机名（禁止使用 -k 跳过验证）
curl -i --cacert ca.crt https://localhost/api/healthz

# 3. 短时高并发触发网关限流，核对返回 HTTP 429
seq 1 80 | xargs -I{} -P 16 curl -s -o /dev/null -w "%{http_code}\n" --cacert ca.crt https://localhost/api/healthz | sort | uniq -c

# 4. 验证 WSS 协议升级与双向消息（也可使用 websocat --ca-file ca.crt wss://localhost/ws）
curl -i --http1.1 --cacert ca.crt \
  -H "Connection: Upgrade" -H "Upgrade: websocket" \
  -H "Sec-WebSocket-Version: 13" -H "Sec-WebSocket-Key: SGVsbG8sIHdvcmxkIQ==" \
  https://localhost/ws
```

如果 `/ws` 返回 `404`，优先检查 `proxy_pass` 路径规则与后端路由前缀是否一致；如果能拿到 `101` 握手成功却总在固定空闲时间后断开，对照后端 WebSocket 心跳间隔与 `proxy_read_timeout 120s`。

## 验收清单

- [ ] 三个入口可构建并能以非 root 用户运行。 <!-- id:c7_4_1 -->
- [ ] Nginx 代理、限流与 WebSocket 协议升级生效。 <!-- id:c7_4_2 -->
- [ ] 通过指定练习 CA 访问 HTTPS 接口，验证证书主机名与推送连通性。 <!-- id:c7_4_3 -->

## 官方参考

- [Nginx · http2 指令与版本变更](https://nginx.org/en/docs/http/ngx_http_v2_module.html#http2)
- [Nginx · WebSocket 反向代理配置](https://nginx.org/en/docs/http/websocket.html)
- [Docker · 构建参数 ARG 多入口构建](https://docs.docker.com/reference/dockerfile/#arg)
