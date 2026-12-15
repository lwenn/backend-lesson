---
id: '3.1'
title: Redis 数据结构与持久化
summary: 理解 Redis 单线程事件循环高性能本质、5 大数据结构底层适用场景、RDB/AOF 持久化与 LRU/LFU 内存淘汰策略。
---

## Redis 命令执行与网络往返

常见命令主要在 Redis 主线程按序执行。内存访问、合适的数据结构和 I/O 多路复用让简单操作很快，实际吞吐还取决于网络往返、数据大小和命令复杂度。比较单条请求与流水线批量请求，注意流水线不提供事务语义。

## 5 大数据结构与持久化机制

RDB 保存某一时点的快照。AOF 记录写操作，刷盘策略会影响延迟和可能丢失的数据窗口。每秒刷盘并非严格保证。纯缓存可以选 allkeys-lru 或 allkeys-lfu，重要状态与可淘汰缓存要分开评估。

| 数据结构 | 典型服务端场景 | 核心命令 |
| --- | --- | --- |
| String | JSON 缓存、分布式锁、限流计数器 | SET EX NX / INCR / DECR |
| Hash | 对象字段级局部更新（如用户属性、购物车） | HSET / HGET / HINCRBY |
| List | 简单异步队列、固定长度最新动态列表 | LPUSH / BRPOP / LTRIM |
| Set | 点赞/抽奖去重、共同关注（交并差集） | SADD / SISMEMBER / SINTER |
| ZSet | 实时排行榜、延迟任务队列（时间戳作 Score） | ZADD / ZREVRANGE / ZRANGEBYSCORE |

## 容易忽略的细节

- 大库中使用 KEYS * 可能长时间阻塞其他操作。需要遍历时用 SCAN 分批读取，并考虑重复返回和并发变化。
- 为作为缓存的键设置与业务一致性要求相适应的 TTL。

## 官方参考

- [Redis · 内存淘汰](https://redis.io/docs/latest/develop/reference/eviction/)
- [Redis · 持久化](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/)
