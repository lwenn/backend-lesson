---
id: '0.2'
title: 搭建本地依赖环境
isMilestone: true
milestoneBadge: 准备
summary: 用 Docker Compose 按需启动数据库、缓存和消息队列。先做 API 的同学可以在进入数据库模块时再回来。
---

## 准备与目标

1. 安装 Docker Compose 插件，确认 `docker compose version` 能输出版本信息。
2. 将配置保存到 `deploy/docker/docker-compose.yml`。示例账号仅用于本地空数据环境。

这三项服务分别承担持久化订单、保存短期计数和传递异步任务。每个容器有自己的进程和网络环境，Compose 把启动参数、端口映射和持久化目录写在一起，便于团队在各自机器上得到相同的依赖拓扑。

## 三项依赖，一份配置

所有端口只绑定回环地址。先单独启动 PostgreSQL，再逐步加入 Redis 和 RabbitMQ。服务处于 running 只表示进程启动，需要再做一次功能检查。

```yaml deploy/docker/docker-compose.yml
services:
  postgres:
    image: postgres:16-alpine
    container_name: goticket-pg
    environment:
      POSTGRES_USER: goticket
      POSTGRES_PASSWORD: secret123
      POSTGRES_DB: goticket
    ports:
      - "127.0.0.1:5432:5432"
    volumes:
      - pg_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U goticket -d goticket"]
      interval: 5s
      timeout: 3s
      retries: 5

  redis:
    image: redis:7-alpine
    container_name: goticket-redis
    command: redis-server --appendonly yes
    ports:
      - "127.0.0.1:6379:6379"
    volumes:
      - redis_data:/data
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 5s
      timeout: 3s
      retries: 5

  rabbitmq:
    image: rabbitmq:4-management-alpine
    container_name: goticket-mq
    environment:
      RABBITMQ_DEFAULT_USER: goticket
      RABBITMQ_DEFAULT_PASS: secret123
    volumes:
      - mq_data:/var/lib/rabbitmq
    hostname: goticket-mq
    ports:
      - "127.0.0.1:5672:5672"   # AMQP 协议端口
      - "127.0.0.1:15672:15672" # Web 管理控制台
    healthcheck:
      test: ["CMD", "rabbitmq-diagnostics", "-q", "ping"]
      interval: 10s
      timeout: 5s
      retries: 5

volumes:
  pg_data:
  redis_data:
  mq_data:
```

以 PostgreSQL 为例，映射左侧指定宿主机回环地址和端口，右侧指定容器内端口。宿主机上的 Go 程序连接 127.0.0.1，另一个同网络的容器则按服务名 postgres 连接。卷会在容器重建后保留旧表和数据，不能假设每次启动都是空库。

## 逐项验证依赖

在项目根目录运行以下命令逐项验证。k6 用于后续模块的高并发压测，如果本机尚未安装可按[k6 官方安装指南](https://grafana.com/docs/k6/latest/set-up/install-k6/)补装（如 macOS 使用 `brew install k6`）。练习结束时可用 `docker compose -f deploy/docker/docker-compose.yml stop` 暂停容器并保留数据。

```sh 本机终端 · Bash
export COMPOSE_FILE=deploy/docker/docker-compose.yml
docker compose up -d postgres
docker compose exec postgres pg_isready -U goticket -d goticket
docker compose up -d redis rabbitmq
docker compose ps
docker compose exec redis redis-cli PING
docker compose exec rabbitmq rabbitmq-diagnostics -q ping
k6 version
```

依次核实进程状态、协议响应和应用所需的能力。Redis 的 PONG 能证明服务器回应了命令，不能证明业务键已经存在。PostgreSQL 即使接受连接，迁移也可能尚未执行。首次排查连接失败时，先确认运行命令的位置和目标端口，再查看对应服务的启动日志。

## 验收清单

- [ ] Go 项目已初始化，go test ./... 通过。 <!-- id:c0_2_1 -->
- [ ] PostgreSQL 可以连接，Redis 返回 PONG，RabbitMQ 诊断通过。 <!-- id:c0_2_2 -->
- [ ] k6 version 能输出版本号，知道如何暂停本地环境。 <!-- id:c0_2_3 -->

## 官方参考

- [Docker · 启动与依赖](https://docs.docker.com/compose/how-tos/startup-order/)
