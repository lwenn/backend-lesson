---
id: volumes
title: 数据卷与容器重建
summary: 容器销毁重建后，怎样确保 PostgreSQL 数据不丢失并分清三类挂载方式？
---

## 写入位置决定持久性

如前所述，容器内部的可写层（`UpperDir`）会随 `docker rm` 一起销毁。需要持久化的状态必须挂载出容器之外。Docker 提供三种主要挂载机制，适用场景和权限模型各不相同：

| 挂载类型 | 宿主存储位置 | 生命周期 | 典型适用场景 | 需要注意的问题 |
| --- | --- | --- | --- | --- |
| **Named Volume（命名卷）** | Docker 管理目录（如 `/var/lib/docker/volumes/`） | 独立于容器，除非显式删除 | 数据库文件（`pg_data`）、Redis AOF | 与具体宿主目录解耦，由 Docker 自动处理初始化权限 |
| **Bind Mount（绑定挂载）** | 宿主机指定的绝对路径 | 完全由宿主机文件系统管理 | 本地开发热加载源码、挂载宿主机 Nginx 配置文件 | 宿主机目录 UID 若与容器内非 root 用户不一致会报权限拒绝 |
| **tmpfs（内存挂载）** | 仅存放在宿主机内存中 | 容器停止即彻底清空 | 临时敏感令牌、高速临时缓存文件 | 不落盘，受限于内存与配额大小 |

## 动手验证：用 Postgres 命名卷跨容器保留数据

下面用两个独立的 PostgreSQL 容器挂载同一个命名卷 `gt-pg-demo`，验证“容器被彻底删除后，数据库表和数据依然跨容器保留”：

```sh 演示 Postgres 数据卷跨容器持久化
# 1. 创建命名卷并启动第一个 Postgres 容器，建表并插入一行测试数据
docker volume create gt-pg-demo
docker run -d --name pg-v1 \
  -e POSTGRES_PASSWORD=secret123 -e POSTGRES_DB=goticket \
  -v gt-pg-demo:/var/lib/postgresql/data \
  postgres:16-alpine

# 等待几秒数据库初始化完成后，写入测试订单
sleep 4
docker exec pg-v1 psql -U postgres -d goticket \
  -c "CREATE TABLE demo_orders(id int); INSERT INTO demo_orders VALUES (42);"

# 2. 彻底删除第一个容器，并用同一镜像和同一命名卷启动新容器 pg-v2
docker rm -f pg-v1
docker run -d --name pg-v2 \
  -e POSTGRES_PASSWORD=secret123 -e POSTGRES_DB=goticket \
  -v gt-pg-demo:/var/lib/postgresql/data \
  postgres:16-alpine

sleep 2
docker exec pg-v2 psql -U postgres -d goticket -c "SELECT * FROM demo_orders;"

# 3. 实验结束后清理演示容器与演示卷
docker rm -f pg-v2 && docker volume rm gt-pg-demo
```

第二个容器 `pg-v2` 依然能读出 `42`。但要记住：**持久化不等于备份**。卷保留了正常写入，也会原封不动地保留误执行 `DROP TABLE` 后的结果，因此生产环境仍需定期做一致性逻辑备份（如 `pg_dump`）并存放在独立存储上。

## 容易忽略的细节：`docker compose down` 与 `-v` 的巨大差别

- 执行 `docker compose down` 会停止并删除当前项目的**容器和网络**，但**默认保留命名卷**，下次 `up` 时数据库数据仍在。
- 一旦加上 `-v` 参数执行 **`docker compose down -v`**，Compose 会**一并删除所有在 `volumes:` 中声明的命名卷**，数据库数据会瞬间清空且无法撤回。执行前务必确认所在目录是不是生产或需要保留数据的环境。

## 独立练习

如果把 GoTicket 迁移到另一台没有共享存储的宿主机，仅仅在新主机上创建同名的 `pg_data` 命名卷能看到旧数据吗？使用 Bind Mount 挂载宿主目录给非 root 容器时需要注意什么？

## 参考解答

不能。默认 `local` 驱动的命名卷只存储在当前宿主机本地，同名不代表有数据；跨机迁移必须先做数据库一致性备份再恢复到新卷。使用 Bind Mount 挂载宿主目录给非 root 容器（例如 UID `65532`）写入时，必须提前在宿主机调整目标目录属主或权限（注意只读配置挂载可加 `:ro`）。

## 官方参考

- [Docker · 数据卷持久化管理](https://docs.docker.com/engine/storage/volumes/)
- [Docker · 存储挂载方式对比](https://docs.docker.com/engine/storage/)
