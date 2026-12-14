---
id: redis
title: Redis 持久化、淘汰与故障恢复
summary: 把缓存命中率、内存压力和回源负载放到同一张时间线上。
---

## 读取故障现场

用本地 Redis 执行下列命令。记录两次采样的差值，计算命中增量除以命中和未命中增量之和。分母为零表示没有样本。

```sh 检查本地 Redis
docker exec goticket-redis redis-cli INFO stats
docker exec goticket-redis redis-cli INFO memory
docker exec goticket-redis redis-cli INFO persistence
docker exec goticket-redis redis-cli INFO replication
docker exec goticket-redis redis-cli SLOWLOG GET 5
```

## 区分过期、淘汰与复制

过期由 TTL 驱动，淘汰由内存压力和策略驱动。主从复制通常异步，故障切换可能读到旧值。Sentinel 负责监控和主从故障转移，Cluster 还按槽分散数据。

| 信号 | 再查一项 | 先做什么 |
| --- | --- | --- |
| expired_keys 突增 | 是否同一批预热 | 打散 TTL，合并同键回源 |
| evicted_keys 上升 | used_memory 与 maxmemory | 检查大对象和淘汰策略 |
| 命中率降且 SQL 激增 | 缓存错误、热点分布 | 限制回源并发，保护数据库 |

## 练习一次冷启动

仅在本地重启 Redis，分别在重启前后记录内存、键数量与请求延迟。启用了 AOF 或 RDB 时，重启可能恢复旧键。用独立的空前缀模拟冷缓存，比较恢复和预热的代价。

## 官方参考

- [Redis · 内存淘汰](https://redis.io/docs/latest/develop/reference/eviction/)
- [Redis · 持久化](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/)
