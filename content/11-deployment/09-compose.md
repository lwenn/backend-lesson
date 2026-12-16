---
id: '6.3'
title: 理解 Docker Compose
summary: 回头深入拆解开篇使用的 docker-compose.yml，理解容器网桥 DNS 解析、健康检查依赖与数据卷持久化机制。
---

## 完整开发环境编排模板

Docker Compose 默认给同一项目创建一个共享网络，容器间直接通过**服务名**作为域名通信（如 `postgres:5432`），并通过 `healthcheck` 确保数据库就绪后再启动业务服务。 这份独立示例在项目根目录运行，演示 API、数据库与缓存的启动依赖。先暂停开篇同端口容器，完整出票链路需合入 RabbitMQ、Relay 和 Worker。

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

逐段读取配置。宿主机访问 127.0.0.1:8080，转发到 api 容器的 8080 端口。api 通过项目默认网络按服务名连接 postgres 和 redis。若在 api 中使用 localhost，目标会变成 api 容器自己。应用仍需显式读取 DATABASE_URL 和 REDIS_ADDR 两个环境变量。

在自己的 Go 工程根目录执行 `docker compose config --services` 核对服务名，再运行 `docker compose up -d --build` 与 `docker compose ps`。postgres 使用 service_healthy，Redis 只要求 service_started。若 API 启动时立刻需要 Redis，应增加相应就绪检查，并让应用能够有限重试。

## 容易忽略的细节

同一 Compose 网络中的 API 可直接连接 `postgres:5432`，因此仅供容器使用时无需发布数据库端口。需要宿主机工具连接时可映射 `127.0.0.1:5432:5432`。左边的端口供宿主机使用，右边是容器监听的端口，改动前者不影响 API 使用的服务地址。

## 官方参考

- [Docker · 启动与依赖](https://docs.docker.com/compose/how-tos/startup-order/)
