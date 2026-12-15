---
id: '6.3'
title: 理解 Docker Compose
summary: 回头深入拆解开篇使用的 docker-compose.yml，理解容器网桥 DNS 解析、健康检查依赖与数据卷持久化机制。
---

## 完整开发环境编排模板

Docker Compose 为所有服务创建独立网桥，容器间直接通过**服务名**作为域名通信（如 `postgres:5432`），并通过 `healthcheck` 确保数据库就绪后再启动业务服务。 这份独立示例在项目根目录运行，演示 API、数据库与缓存的启动依赖。先暂停开篇同端口容器，完整出票链路需合入 RabbitMQ、Relay 和 Worker。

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

## 容易忽略的细节

- 数据库容器千万不要把 `5432:5432` 直接暴露到公网网卡，若需本机工具连接，应绑定到回环地址 `127.0.0.1:5432:5432`。

## 官方参考

- [Docker · 启动与依赖](https://docs.docker.com/compose/how-tos/startup-order/)
