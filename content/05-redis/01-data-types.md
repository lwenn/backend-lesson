---
id: '3.1'
title: Redis 数据结构与持久化
summary: 理解为什么引入 Redis、5 大核心数据结构的命令演练，以及缓存与关系型数据库的职责边界。
---

## 为什么需要 Redis，以及它与关系型数据库的边界

PostgreSQL 擅长靠磁盘 B+ 树和 ACID 事务守住交易账本，但面对开票前每秒数万次“查场次详情、查实时余票排行榜、防刷限流”读流量，直接打穿关系型数据库不仅浪费昂贵的连接池预算，延迟也会从毫秒退化到秒级。

Redis 把数据直接放在内存里，并通过单线程内存命令执行避免进程内锁竞争，单实例即可提供微秒到亚毫秒级的读写响应。不过，引入内存数据库前必须先划清职责边界：

| 职责维度 | Redis（内存数据结构层） | PostgreSQL（权威交易存储层） |
| --- | --- | --- |
| 定位 | 热点读缓存、计数器、限流窗口、临时会话、分布式租约 | 订单、库存余额、资金账本等唯一事实源（Source of Truth） |
| 数据丢失后果 | 缓存在内存淘汰或意外重启后可回源重建 | 订单和交易状态一旦丢失或错乱将引发资损 |
| 原子更新 | 单命令原子性（如 `DECR`）或短 Lua 脚本 | 跨表 ACID 事务 + 行锁 + `CHECK` 约束 |

如果应用先执行 `GET event:42:stock` 读出 `10`，在 Go 内存算出 `9` 再 `SET` 回去，两个并发请求同样会覆盖丢扣；应直接交由服务端原子命令 `DECR` 或 Lua 脚本处理。

## 5 大核心数据结构与 redis-cli 演练

Redis 并不是简单的键值字典，键固定为字符串（如 `event:42`），而值支持五种各具语义的数据结构：

| 数据结构 | 典型服务端场景 | 核心命令 | 底层复杂度特性 |
| --- | --- | --- | --- |
| `String` | JSON 序列化缓存、分布式锁、限流计数器 | `SET EX NX` / `GET` / `DECR` | 整存整取，单值最大 512MB |
| `Hash` | 对象字段级局部读写（场次局部属性、用户资料） | `HSET` / `HGET` / `HINCRBY` | 小对象紧凑编码，改单个字段不需重写整串 JSON |
| `List` | 简易异步队列、固定长度最新动态流 | `LPUSH` / `BRPOP` / `LTRIM` | 双向链表/紧凑块，头尾操作 `O(1)`，按索引访问 `O(N)` |
| `Set` | 活动去重（一人一票登记）、共同关注交并差 | `SADD` / `SISMEMBER` / `SINTER` | 唯一无序集合，成员查重 `O(1)` |
| `ZSet` | 实时票房排行榜、延迟任务队列（时间戳作 Score） | `ZADD` / `ZREVRANGE` / `ZRANGEBYSCORE` | 按分值有序的跳跃表，`O(log N)` 插入与范围检索 |

在本地容器运行下面 `redis-cli` 命令（`docker exec -it goticket-redis redis-cli`），依次体验五种结构的创建、读取与过期设置：

```sh 本地 Redis 五大核心结构动手演练
# 1. String: 缓存场次摘要并设置 60 秒过期
SET demo:str:event:42 '{"title":"Go Live","price":9900}' EX 60
GET demo:str:event:42

# 2. Hash: 仅更新场次余票字段，无需序列化整份对象
HSET demo:hash:event:42 title "Go Live" stock 10
HINCRBY demo:hash:event:42 stock -1
HGETALL demo:hash:event:42

# 3. List: 保留最近 3 条抢票动态（头插 + 裁剪）
LPUSH demo:list:feed "u101" "u102" "u103" "u104"
LTRIM demo:list:feed 0 2
LRANGE demo:list:feed 0 -1

# 4. Set: 活动防重名单（第二次 SADD 返回 0 表示已存在）
SADD demo:set:bought:42 u101 u102
SISMEMBER demo:set:bought:42 u101

# 5. ZSet: 热门场次销量榜（按销量从高到低取前 2）
ZADD demo:zset:hot 150 "event:42" 320 "event:88" 90 "event:12"
ZREVRANGE demo:zset:hot 0 1 WITHSCORES
```

关于底层[紧凑编码与内存成本](#read/redis-encoding)、[事件循环与慢命令](#read/redis-loop)、[内存淘汰策略](#read/eviction)以及[RDB/AOF 持久化机制](#read/redis)，后续各专课会展开拆解并附带专项实验。

## 容易忽略的细节与练习

- **严禁在生产库运行 `KEYS *`**：该命令一次遍历全库键空间并阻塞主线程，大库中会直接卡死所有请求。需要排查键名时请使用游标分批扫描 `SCAN 0 MATCH demo:* COUNT 100`，不断传入上轮返回的新游标直到游标回到 `0` 为止。
- **所有纯缓存键必须设置 TTL**：未设置过期时间的缓存键会持续驻留内存直到触发全库淘汰，结合随机抖动 TTL 可防止集中失效。
- **思考练习**：如果需要存储 10 万个场次的标题、价格和状态，并且每次查看列表只需要展示标题和价格，而后台每隔几分钟会单独修改某个场次的状态，用 `String(JSON)` 还是 `Hash` 更合适？为什么？

## 官方参考

- [Redis · 数据类型全览](https://redis.io/docs/latest/develop/data-types/)
- [Redis · SCAN 增量遍历命令](https://redis.io/docs/latest/commands/scan/)
