---
id: eviction
title: 过期、淘汰与容量规划
summary: 设置了 30 分钟有效期，节日前为什么几分钟就未命中？
---

## 两条删除路径：TTL 过期清理机制深度解析

Redis 里的一个键可能出于两种完全不同的原因消失：**自然过期（Expiration）** 与 **内存淘汰（Eviction）**。

如果业务设了 1,000 万个各带 30 分钟过期的键，Redis 显然不可能在内存里挂 1,000 万个精确定时器（CPU 和调度器会直接炸掉）。Redis 采用的是**惰性删除 + 定期采样删除**的双重组合：

1. **惰性删除（Lazy Expiration）**：只有当客户端下次访问这个键（如 `GET`、`HGET`）时，Redis 才检查它的过期时间戳；若已到期，当场删掉并返回空。优点是不浪费任何 CPU 巡检冷键；缺点是**已经过期但一直没人再访问的键会长期赖在内存里不释放**。
2. **定期采样删除（Active Expiration）**：为了防止上述“僵尸过期键”撑爆内存，Redis 后台定时任务（默认 `hz = 10`，即每 **100ms** 触发一轮）会在每个数据库中**随机抽取 20 个设了过期时间的键**检查；删掉其中过期的键后，如果本轮过期比例**超过 25%**，说明库里积压了大量过期键，立刻再抽 20 个循环清理（同时设有单轮时间上限约 25ms，绝不因清理卡死主线程）。

```text Redis 过期清理双重触发路径示意图
[路径 A: 惰性删除 (读时触发)]
  客户端 GET k1 ──▶ expireIfNeeded(k1) ──▶ 已过期? ──(是)──▶ 同步删除 k1 并返回 nil

[路径 B: 定期采样 (每 100ms 后台触发，防未访问键漏内存)]
  serverCron (10Hz) ──▶ 从 expires 字典随机抽 20 个键检查并删掉过期键
                          ├── 过期占比 <= 25%: 结束本轮，等待下个 100ms
                          └── 过期占比 > 25%:  立刻再抽 20 个继续删 (单轮耗时达 25ms 上限强制让出主线程!)
```

## 内存上限淘汰与 8 种 `maxmemory-policy` 对比

当实际内存占用触及 `maxmemory` 上限时，无论剩余 TTL 还有 29 分钟还是 1 天，只要触发新写入，Redis 就会按照配置的淘汰策略挑一批键强行驱逐。注意 Redis 的 **近似 LRU** 与 **LFU** 设计极巧：

- **近似 LRU**：并不维护一条锁死全局的大链表，而是每次随机采样 `maxmemory-samples`（默认 **5**，调到 10 接近真 LRU）个键放进候选池，从中淘汰空闲时间最长的那个；
- **近似 LFU**：复用 `redisObject` 里原本存时间戳的 24 bit 字段，拆成“16 bit 上次访问分钟时间 + 8 bit 对数频次计数器（Morris Counter）”，通过 `lfu-log-factor` 控制增长难度、通过 `lfu-decay-time` 随时间衰减旧热点，避免“去年爆红过一次的键永远赖在缓存里”。

| 淘汰策略 | 挑选范围 | 算法细节与适用场景 |
| --- | --- | --- |
| `noeviction`（默认） | 不淘汰任何键 | 写满后所有申请内存的写入命令直接报错（适合不能丢的分布式锁或队列，**绝不能用于纯缓存**） |
| `allkeys-lru` | 全库所有键 | 近似淘汰最近最久未使用的键（纯缓存最稳妥的通用默认策略） |
| `allkeys-lfu` | 全库所有键 | 按对数频次与衰减机制淘汰**访问频率最低**的键，防偶发全量扫描冲刷热缓存 |
| `allkeys-random` | 全库所有键 | 随机淘汰（极少使用，仅当所有键访问概率完全均匀时才考虑） |
| `volatile-lru` | **仅设了 `TTL` 的键** | 同库混存“无 TTL 持久配置 + 带 TTL 缓存”时，保护持久键不被误删 |
| `volatile-lfu` | **仅设了 `TTL` 的键** | 同上，按访问频次淘汰带过期时间的缓存键 |
| `volatile-random` | **仅设了 `TTL` 的键** | 随机淘汰带过期时间的键 |
| `volatile-ttl` | **仅设了 `TTL` 的键** | 对比采样池里键的剩余存活时间，优先淘汰最快过期的键 |

> [!WARNING]
> 若在一个纯缓存实例上保留了默认的 `noeviction`，一旦缓存打满 `maxmemory`，业务所有 `SET` 回填全部报错，紧接着大量查询全打穿到数据库！而如果在混存了接口幂等键（未设保护）的实例上误开了 `allkeys-lru`，幂等记录被提前驱逐就会直接导致重复下单/重复扣款。

## 容量规划计算例题与四大隐性余量

给生产 Redis 做容量规划，最忌讳按“1 条 JSON 1 KB × 100 万条 = 1 GB”拍脑袋买机器。真实节点物理内存必须算进四块隐性成本：

1. **对象元数据与指针开销**：`redisObject` + `dictEntry` + `SDS`（实测看样本 `MEMORY USAGE`）。
2. **内存碎片率 `mem_fragmentation_ratio`（`used_memory_rss / used_memory`）**：正常 jemalloc 分配器约 `1.05 ~ 1.25`；若长期频繁更新不等长键值导致碎片飙到 `1.5+`，意味着实际物理内存多吃掉 50%（而 `< 1.0` 则说明已经用到慢如蜗牛的 Swap 交换分区，极度危险！）。
3. **主从复制积压缓冲区 `repl_backlog_size`**：通常预留几十到几百 MB。
4. **RDB / AOF 重写 `fork()` 写时复制（CoW）安全余量**：后台生成快照或 AOF 重写时，如果期间主库写并发极高导致大量内存页被修改，Linux `Copy-on-Write` 最多可能额外复制出接近当前数据量的内存页。

**容量计算实战例题：**
假设 GoTicket 需要缓存 **500 万条**场次与热销详情，用 `MEMORY USAGE` 实测单条含元数据平均占 **600 字节**，主从复制积压缓冲区配置 `256 MiB`：
- **纯 Redis 数据体量**：`5,000,000 × 600 B ≈ 3.0 GB`；
- **加上碎片系数（按 `1.2` 计）与缓冲区**：`3.0 GB × 1.2 + 0.25 GB ≈ 3.85 GB`；
- **加上持久化 `fork()` CoW 安全水位（建议常态使用率不超过容器/节点物理内存的 `60%~70%`）**：`3.85 GB / 0.65 ≈ 5.9 GB` → **生产应选 `8 GB` 规格节点并把 `maxmemory` 设为 `5.5 GB`**（如果完全关闭本地持久化只做纯内存缓存且无 `fork`，`maxmemory` 可适当放到物理内存的 `75%~80%`）。

## 动手验证：区分正常过期与内存驱逐

在本地 Redis 运行下面命令，观察过期计数、淘汰计数与碎片率指标：

```sh 区分 expired_keys 与 evicted_keys 及检查碎片率
redis-cli CONFIG GET maxmemory
redis-cli CONFIG GET maxmemory-policy
redis-cli INFO memory | grep -E 'used_memory_human|used_memory_rss_human|maxmemory_human|mem_fragmentation_ratio'
redis-cli INFO stats | grep -E 'expired_keys|evicted_keys|keyspace_'
```

压测前后对比采样：如果 `expired_keys` 上升，说明 TTL 正常到期；如果 **`evicted_keys` 持续飙升且缓存命中率暴跌**，则说明内存容量严重不足或混入了大 Key——此时把 TTL 从 5 分钟延长到 30 分钟不仅没用，反而会让更多冷键赖在内存里加速挤掉热数据！

## 独立练习

1. 压测前后采样发现 `expired_keys` 只增加了 30，但 `evicted_keys` 暴增了 8,000，命中率从 96% 跌到 62%。此时把缓存 TTL 从 5 分钟延长到 1 小时能解决问题吗？如果该实例同时存着支付幂等校验键，用 `allkeys-lru` 会带来什么灾难？
2. 巡检发现某台 Redis 的 `mem_fragmentation_ratio` 突然跌到 `0.85`，而且响应延迟出现百毫秒级毛刺，这是什么信号？

## 参考解答

1. 延长 TTL 不仅不能解决，反而会让大量本该自然退出的冷数据继续占着内存，进一步推高 `evicted_keys` 把刚写入的热键也挤出去。应核算热数据集体量、清理大 Key 并扩容或拆分成纯缓存实例。更重要的是，在 `allkeys-lru` 下，与缓存混放的支付幂等键随时可能被驱逐，丢失后就等于失去防重能力——涉及交易正确性的状态必须放在关系型数据库或独立的持久化实例（`noeviction`）中。
2. `used_memory_rss` 小于 Redis 实际申请的 `used_memory`，说明操作系统物理内存已经耗尽，被迫把一部分 Redis 内存页换出到了磁盘 **Swap 分区**。每次读写命中 Swap 页都会触发磁盘 I/O 阻塞单线程主循环，必须立刻释放宿主机内存或扩容节点并关闭 Swap。

## 官方参考

- [Redis · 内存淘汰策略与近似 LRU/LFU](https://redis.io/docs/latest/develop/reference/eviction/)
- [Redis · EXPIRE 过期清理机制](https://redis.io/docs/latest/commands/expire/)
- [Redis · INFO 内存指标与碎片率](https://redis.io/docs/latest/commands/info/)
