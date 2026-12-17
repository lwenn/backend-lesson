---
id: redis
title: Redis 持久化、淘汰与故障恢复
summary: 理解 RDB（fork Copy-on-Write）与 AOF（fsync 与 Rewrite）持久化原理，并在故障现场综合诊断。
---

## RDB 快照与 AOF 日志原理对比

前面解决了缓存淘汰与数据结构问题，接下来看 Redis 重启后数据如何从磁盘恢复。Redis 提供 **RDB**（全量快照）与 **AOF**（追加写日志）两种持久化机制（Redis 4.0+ 支持混合持久化，先写 RDB 头再追加增量 AOF）：

```text RDB (BGSAVE fork + CoW) 与 AOF (写命令追加 + 刷盘) 机制对比
1. RDB 全量快照 (BGSAVE):
   主进程 ──fork()──▶ 子进程 (共享同一批只读物理内存页!)
     │                   └──▶ 顺序遍历全库内存，写出 dump.rdb 紧凑二进制文件
     └── 期间主进程收到写请求 ──▶ OS 触发 Copy-on-Write (复制修改的那 4KB 内存页!)
                                  (若写 QPS 极高，CoW 会造成内存瞬间翻倍抖动与 fork 卡顿!)

2. AOF 追加日志 (Append-Only File):
   主线程执行写命令 ──▶ 追加文本协议到 AOF Buffer ──▶ 根据 appendfsync 刷盘:
     ├── always:   每条命令 fsync (最安全，吞吐大跌)
     ├── everysec: 每秒后台线程 fsync 1次 (默认推荐，最多丢 ~1s 数据)
     └── no:       完全交给 OS 刷盘 (最快，宕机丢数据窗口不可控)
   AOF 文件膨胀 ──▶ 触发 BGREWRITEAOF (fork 子进程按当前内存重写瘦身，消除冗余 INCR/DEL)
```

把两者的恢复速度与数据丢失窗口放进同一张表对照：

| 对比维度 | RDB（`dump.rdb`） | AOF（`appendonly.aof`） | 混合持久化（`aof-use-rdb-preamble yes`） |
| --- | --- | --- | --- |
| 恢复启动速度 | **极快**（直接反序列化加载内存） | 较慢（需逐条重放全部历史写命令） | **快**（基础部分走 RDB，尾部增量走 AOF） |
| 宕机丢失窗口 | 较大（从上次快照到宕机之间全丢，如几分钟~几小时） | 小（`everysec` 下通常约 1 秒左右） | 小（同 AOF `everysec`） |
| 性能与内存抖动 | `fork` 瞬间微阻塞 + 写时复制内存波动 | 持续顺序追加写 + Rewrite 时同样需要 `fork` | 兼顾较小体积与快恢复 |

切记：不管开启哪种持久化，对于**纯缓存实例**，有时甚至故意关闭落盘以榨干网络性能（重启后靠有限并发预热从 DB 重建）；而涉及**唯一状态或会话凭据**时，必须先厘清“丢最后 1 秒写操作”业务能否承受。

## 读取故障现场

用本地 Redis 执行下列命令排查异常。每次记录两次 `INFO stats` 的差值，用 `hits_delta / (hits_delta + misses_delta)` 计算区间实时命中率（分母为零代表没有访问样本）：

```sh 检查本地 Redis 运行全景
docker exec goticket-redis redis-cli INFO stats
docker exec goticket-redis redis-cli INFO memory
docker exec goticket-redis redis-cli INFO persistence
docker exec goticket-redis redis-cli INFO replication
docker exec goticket-redis redis-cli SLOWLOG GET 5
```

一次采样看到的 `keyspace_hits` 和 `keyspace_misses` 是进程启动以来的总累计值，容易被夜里低峰掩盖；若一分钟内 `hits` 从 9000 增到 9450、`misses` 从 1000 增到 1050，则这一分钟实时命中率为 `450 / 500 = 90%`。如果发现计数突然清零倒退，说明实例刚刚发生了重启（如 OOM Killer 杀掉或配置了崩溃重启）。

结合前面学到的信号做联合定位：

| 故障信号 | 优先关联检查项 | 第一时间应急动作 |
| --- | --- | --- |
| `expired_keys` 突增 | 是否整批预热使用了相同固定 TTL | 打散 TTL 抖动，开启 `singleflight` 合并回源 |
| `evicted_keys` 上升 | `used_memory`、`maxmemory` 与 `CoW` 峰值 | 排查大 Key、切换纯缓存策略或扩容 |
| `latest_fork_usec` 极高 | 实例内存是否太大（如 > 20GB） | 拆小单实例规格（如 4~8GB/分片），避开高峰期 Rewrite |
| 命中率暴跌且 SQL 飙升 | 是否出现连接错、冷启动或热点失效 | 限制 DB 回源并发信号量，保护数据库不被击垮 |

## 练习一次冷启动

仅在本地重启 Redis，分别在重启前后记录内存占用、键数量与请求延迟。启用 RDB/AOF 时重启会按文件恢复旧键；可用独立的空前缀键模拟一次“完全无缓存”的冷启动，对比“等待磁盘加载 AOF/RDB”与“直接从 DB 预热”的耗时差异。恢复演练不仅要看 `PING` 返回 `PONG`，更要限制预热并发度与重试次数，防止刚拉起 Redis 就把数据库打死。

## 官方参考

- [Redis · RDB 与 AOF 持久化详解](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/)
- [Redis · 内存淘汰与过期策略](https://redis.io/docs/latest/develop/reference/eviction/)
