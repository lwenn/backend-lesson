---
id: compose-health
title: 依赖就绪与容器网络
summary: 数据库容器已经显示 Up，API 首次迁移或查询为什么仍然连接失败？
---

## 端口监听不等于应用就绪

同一 Compose 网络内，Docker 通过内嵌 DNS 服务器（`127.0.0.11`）把服务名解析成同网桥内的容器 IP。但容器状态变成 `Up` 只代表主进程存在，数据库启动过程中会经历四个明显不同的时刻：

```text 数据库容器从启动到可服务的时间线
  容器创建 (created) ─▶ 进程启动/恢复 WAL ─▶ 端口开始监听 ─▶ pg_isready 成功 ─▶ 业务表迁移完成
                                              ▲                ▲                 ▲
                                    此时连接可能报错   此时连接可通，但   此时接口才能
                                    "database starting" 业务表可能还不存在  正常读写订单
```

如果 `depends_on` 没有配 `condition: service_healthy`，API 在进程刚起但未准备好接受连接时就会收到 `connection refused` 或 `the database system is starting up`；即使 `pg_isready` 已经成功，也只能说明数据库能接受连接，不代表业务表已经完成迁移（Migration）。

## 动手验证：排查内网 DNS 与健康状态

在上一节已经编排好的 Compose 项目中，无需修改整份配置，直接用以下排查命令区分“DNS 解析不通”、“进程未就绪”和“健康检查失败”：

```sh 排查 Compose 内网解析与健康检查日志
# 1. 查看各服务当前状态与健康标记 (healthy / starting / unhealthy)
docker compose ps

# 2. 查看 postgres 最近几次健康检查的原始输出与退出码
docker inspect --format '{{json .State.Health}}' "$(docker compose ps -q postgres)"

# 3. 从 api 容器内部验证服务名 DNS 解析与端口连通（不依赖 api 自身业务日志）
docker compose exec api getent hosts postgres
docker compose exec api sh -c 'nc -zv postgres 5432'

# 4. 确认数据库健康后，检查目标业务表是否已经迁移到位
docker compose exec postgres psql -U goticket -d goticket -c "SELECT to_regclass('public.orders');"
```

当 `docker compose ps` 显示 `unhealthy` 时，重点查看 `docker inspect ... .State.Health` 返回的 `Log` 数组，里面直接记录了健康检查命令的标准错误输出与超时状态；如果 `SELECT to_regclass('public.orders')` 返回空，说明连接通了但尚未运行建表迁移。

## 独立练习

`pg_isready` 成功能否证明 `orders` 表已经迁移完成？如果在系统运行期间数据库重启，`depends_on` 能否自动让 API 恢复或重连？

## 参考解答

都不能。`pg_isready` 只探测数据库实例是否开始接收连接，不能证明表结构版本是否匹配；应把数据库迁移作为独立初始化步骤（或受控启动步骤）并记录迁移版本。`depends_on` 也只在**启动编排阶段**生效，运行期间数据库重启时，API 能否恢复依赖驱动连接池的摘除重连、应用层的有限重试与自身的 `/readyz` 就绪探针状态切换。

## 官方参考

- [Docker · Compose 服务启动顺序与健康依赖](https://docs.docker.com/compose/how-tos/startup-order/)
- [Docker · Dockerfile HEALTHCHECK 指令说明](https://docs.docker.com/reference/dockerfile/#healthcheck)
