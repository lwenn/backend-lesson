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

一次采样看到的 hits 和 misses 是累计值，可能包含很长一段低峰。若一分钟内 hits 从 9000 增到 9450，misses 从 1000 增到 1050，这一分钟命中率为 450 除以 500，即 90%。若计数器倒退，先确认实例是否重启。

## 区分过期、淘汰与复制

过期由 TTL 驱动，淘汰由内存压力和策略驱动。主从复制通常异步，故障切换可能读到旧值。Sentinel 负责监控和主从故障转移，Cluster 还按槽分散数据。

| 信号 | 再查一项 | 先做什么 |
| --- | --- | --- |
| expired_keys 突增 | 是否同一批预热 | 打散 TTL，合并同键回源 |
| evicted_keys 上升 | used_memory 与 maxmemory | 检查大对象和淘汰策略 |
| 命中率降且 SQL 激增 | 缓存错误、热点分布 | 限制回源并发，保护数据库 |

检查持久化要看最近一次快照和 AOF 写入是否成功，检查复制则要看副本连接和偏移量。主库刚确认的键若还没传到副本，故障切换后可能读不到。缓存缺失可以重新加载，有唯一业务意义的记录则需要与持久存储核对。

## 练习一次冷启动

仅在本地重启 Redis，分别在重启前后记录内存、键数量与请求延迟。启用了 AOF 或 RDB 时，重启可能恢复旧键。用独立的空前缀模拟冷缓存，比较恢复和预热的代价。

保持相同请求速率，记录重启前、刚恢复和预热后的三组数据。若服务已能回应 PING，数据库查询量却突然放大，应检查热点键是否已恢复和本地缓存是否为空。恢复计划应同时限制重建期间的并发与重试量。

## 官方参考

- [Redis · 内存淘汰](https://redis.io/docs/latest/develop/reference/eviction/)
- [Redis · 持久化](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/)
