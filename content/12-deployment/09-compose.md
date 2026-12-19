---
id: '6.3'
title: 理解 Docker Compose
summary: 用 docker-compose.yml 编排多服务开发环境，理解容器网桥 DNS 解析、健康检查依赖与数据卷持久化机制。
---

## 完整开发环境编排模板

单靠 `docker run` 手动维护多个容器的网络、环境变量和端口映射很快就会出错。Docker Compose 用一份声明式的 `docker-compose.yml` 把应用与依赖组织在一起：它默认给同一项目创建独立网桥，容器间可以直接通过**服务名**作为域名通信（如 `postgres:5432`），并通过 `healthcheck` 与 `depends_on` 协调启动顺序。

下面是一份独立的开发环境编排模板（含 API、PostgreSQL 与 Redis；完整出票链路还会继续接入 RabbitMQ、Relay 与 Worker）。在项目根目录运行前，先停止本机同端口容器以免端口冲突：

```yaml docker-compose.yml
services:
  api:
    build: .
    ports:
      - "127.0.0.1:8080:8080"
    environment:
      DATABASE_URL: "postgres://goticket:secret123@postgres:5432/goticket?sslmode=disable"
      REDIS_ADDR: "redis:6379"
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_started
    restart: unless-stopped

  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: goticket
      POSTGRES_PASSWORD: secret123
      POSTGRES_DB: goticket
    volumes:
      - pg_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U goticket -d goticket"]
      interval: 5s
      timeout: 3s
      retries: 5

  redis:
    image: redis:7-alpine
    command: redis-server --appendonly yes
    volumes:
      - redis_data:/data

volumes:
  pg_data:
  redis_data:
```

逐段核对网络与依赖关系：宿主机访问 `127.0.0.1:8080` 会转发到 `api` 容器的 `8080` 端口；`api` 则在同一默认网络内按服务名连接 `postgres:5432` 与 `redis:6379`。如果 `api` 把数据库地址写成 `localhost:5432`，请求会被发往 `api` 容器自己的回环网卡并失败。

在 Go 工程根目录执行以下命令检查解析后的配置、构建并启动服务：

```sh 校验与启停 Compose 服务
docker compose config --services
docker compose up -d --build
docker compose ps
```

注意 `postgres` 使用了 `condition: service_healthy`（等待 `pg_isready` 通过），而 `redis` 只配置了 `service_started`（容器创建即放行）。若 `api` 启动瞬间强依赖 Redis，同样应为 Redis 补齐健康检查并在应用内保留有限退避重试。

## 容易忽略的细节

- 同一 Compose 网络中的 `api` 可直接连接 `postgres:5432`，因此仅限容器内部互访时**无需在 `postgres` 上配置 `ports:` 暴露到宿主机**。若需要用本机数据库客户端连接排查，可临时映射 `"127.0.0.1:5432:5432"`，左边是宿主机端口，右边是容器监听端口，改动左边不影响 `api` 使用的服务内网地址。
- 生产环境切勿把真实密码硬编码进提交到 Git 的 `docker-compose.yml` 中，应通过 `.env`（加入 `.gitignore`）或外部密钥管理注入。

## 官方参考

- [Docker · Compose 服务启动顺序与健康依赖](https://docs.docker.com/compose/how-tos/startup-order/)
- [Docker · Compose 网络与服务发现](https://docs.docker.com/compose/how-tos/networking/)
