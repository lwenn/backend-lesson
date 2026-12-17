---
id: redis-encoding
title: 对象编码与内存成本
summary: 相同数量的场次，为什么一组 Hash 占用突然变大？
---

## `redisObject` 元数据开销与五种类型的底层编码切换

在 Redis 里存储一个键值对，绝对不只是把业务字符串放进内存那么简单。每一个值都要包一层 **`redisObject` 结构体（固定 16 字节）**：包含 4 bit 类型、4 bit 编码、24 bit LRU/LFU 访问信息、32 bit 引用计数以及 64 bit 指向底层数据的指针；如果再算上全局哈希表节点 `dictEntry`（24 字节，按 jemalloc 内存分配器向上对齐到 32 字节）和键值对 `SDS`（Simple Dynamic String）对象头，仅仅存一个极短的键值，元数据开销就能轻松吃掉五六十字节。

为了把元数据成本压到最低，Redis 为 5 种常用数据类型设计了“**小数据用紧凑连续编码、大数据无缝升级为索引结构**”的双层甚至三层编码体系：

| 数据类型 | 底层编码演进顺序 | 核心切换阈值（Redis 7 默认值） | 内存与性能权衡 |
| --- | --- | --- | --- |
| `String` | `int` → `embstr` → `raw` | `int`（64 位有符号整数）；`embstr`（长度 ≤ **44 字节**）→ `raw`（> 44 字节） | `embstr` 把 `redisObject`(16B) + `sdshdr8`(3B) + 字符串 + `\0`(1B) 拼进同一块 64B jemalloc 连续内存，少一次堆分配与指针跳转 |
| `Hash` | `listpack` → `hashtable` | `hash-max-listpack-entries = 512`；`hash-max-listpack-value = 64`（字节） | `listpack` 把所有字段紧凑排成一整块连续字节，省掉全部哈希桶与指针；超限后转 `O(1)` 哈希表 |
| `List` | `listpack` → `quicklist` | `list-max-listpack-size = -2`（单个 `listpack` 节点上限 8 KiB） | 多个 `listpack` 用双向链表串成 `quicklist`，兼顾头部/尾部插入与内存紧凑 |
| `Set` | `intset` → `listpack` → `hashtable` | `set-max-intset-entries = 512`；Redis 7.2 起非整数小集合先用 `listpack`（≤ 128 项 / 64B） | 纯整数有序数组二分查找极省内存；混入字符串或数量超限后升级 |
| `ZSet` | `listpack` → `skiplist` + `dict` | `zset-max-listpack-entries = 128`；`zset-max-listpack-value = 64`（字节） | 小规模直接连续存储省去跳表多层指针与字典索引；超限后同时维护跳表与哈希表 |

```text Hash 两种底层编码内存结构对比 (以 512 字段 / 64 字节为分水岭)
1. listpack (紧凑连续内存块，无内部指针，Redis 7 起取代 ziplist):
   +--------+---------+---------+-------+---------+------+-----+
   | totalB | numElem | "title" | "Show"| "stock" | "10" | END |
   +--------+---------+---------+-------+---------+------+-----+
   ▲ 整块只占 1 个 redisObject! 优点: 内存极省、CPU L1 缓存命中高；缺点: 顺序遍历定位

2. hashtable (全局字典结构: 桶数组 + dictEntry 链表 + 独立 SDS 对象):
   buckets[]: [0]->NULL  [1]->[dictEntry*]  [2]->NULL  [3]->[dictEntry*]
                                  │                          │
                                  ▼                          ▼
                       (SDS key* -> SDS val*)     (SDS key* -> SDS val*)
   ▲ 优点: O(1) 哈希直接定位；缺点: 每个字段多出数十字节指针、对齐与碎片开销
```

## 为什么编码升级是单向不可逆的

初学者常会问：“如果我往 `Hash` 里临时插了一个 100 字节的字段触发升级成 `hashtable`，紧接着立刻 `HDEL` 删掉它，Redis 会不会自动退回省内存的 `listpack`？”

答案是**不会**。编码转换是一条单向不可逆之路（String 也是如此：`embstr` 本质是只读连续块，哪怕对一个 10 字节的 `embstr` 执行 `APPEND` 变成 12 字节，也会直接升级为 `raw`）。原因有两个：

1. **避免边界抖动（Oscillation）**：如果业务频繁在第 512 与 513 个元素之间反复增删，每次跨越阈值都把整张几千字节的对象来回重分配、拷贝、释放，CPU 会被无意义的编码转换打满。
2. **退化扫描成本不可控**：每次 `HDEL` 时要遍历确认剩余所有字段长度是否都 ≤ 64 字节，这会把原本 `O(1)` 的删除退化成 `O(N)` 扫描，直接阻塞单线程主循环。

## 工程优化：小分片 Hash 拆分控制单对象内存

当业务有 1,000 万个简短的用户状态或场次属性（比如每个只有 3 个字段：`status`、`tier`、`updated_at`）时，如果存成 1,000 万个顶层 `String` 或独立 `Hash`，1,000 万个顶层 `dictEntry` 和 `redisObject` 本身就会白白吃掉近 **1 GB** 纯元数据内存！

工程上经典的极致省内存手法是**定长分片小 Hash（Hash Bucketing）**：

```text 定长分片小 Hash 布局 (每桶固定 <= 256 个子项，死守 listpack 阈值内)
常规平铺:  user:attr:100001 -> "vip"  ... (1000 万个顶层键 = 1000 万份 dictEntry + redisObject)
分片分桶:  HSET user:attr:bucket:390  "100001" "vip"  "100002" "std" ... (每 256 个 ID 归入同一桶)
           ▲ 计算方式: bucket = userID / 256, field = userID % 256
           ▲ 结果: 顶层键锐减 256 倍，且每桶稳定停留在 listpack 编码，整体内存常可省下 60%~80%!
```

> [!WARNING]
> 分片 Hash 有两个明确代价：**无法给桶内单个用户单独设置 `EXPIRE` 过期时间**（TTL 只能挂在顶层 `bucket` 键上），且单桶元素上限务必控制在 `hash-max-listpack-entries`（512）的一半左右（如 100~256）并确保字段值 ≤ 64 字节，否则一旦某桶意外退化成 `hashtable`，内存不降反升。

## 动手验证：实测 `listpack` 与 `hashtable` 差异

在本地 Redis 运行下面命令，观察 `String` 的 44 字节分界线以及 `Hash` 不可逆升级的内存变化：

```sh 验证 String 44 字节边界与 Hash 不可逆升级
redis-cli CONFIG GET 'hash-max-listpack-*'

# 1. 验证 String: 44 字节为 embstr，45 字节立刻变 raw
redis-cli SET demo:s44 "$(printf 'a%.0s' {1..44})"
redis-cli OBJECT ENCODING demo:s44
redis-cli SET demo:s45 "$(printf 'a%.0s' {1..45})"
redis-cli OBJECT ENCODING demo:s45

# 2. 验证 Hash 升级不可逆
redis-cli DEL demo:event:7 demo:event:big
redis-cli HSET demo:event:7 title Show stock 10
redis-cli OBJECT ENCODING demo:event:7
redis-cli MEMORY USAGE demo:event:7

redis-cli HSET demo:event:big title Show stock 10 desc "$(printf 'a%.0s' {1..100})"
redis-cli OBJECT ENCODING demo:event:big
redis-cli MEMORY USAGE demo:event:big

# 删掉超长字段后编码仍停留在 hashtable
redis-cli HDEL demo:event:big desc
redis-cli OBJECT ENCODING demo:event:big
```

## 独立练习

1. 如果业务为了“减少顶层键数量”，把 10 万个用户的完整资料（包含头像 URL 和长简介）全塞进同一个名为 `users:all` 的大 `Hash` 里，会踩到哪三个坑？
2. 为什么修改配置文件里的 `hash-max-listpack-entries` 后，已经存在于内存中的老 `hashtable` 键不会自动缩回 `listpack`？

## 参考解答

1. 第一，10 万个字段远超 512 上限且值超 64 字节，直接退化成巨型 `hashtable`，不仅没省到内存，还制造了一个[热键与大键](#read/hotkeys)；第二，Redis 无法对 `Hash` 的单个字段设 TTL，过期清理无从下手；第三，一旦有人误执行 `HGETALL users:all`，单次吐出几十 MB 会瞬间阻塞 Redis 主线程和网卡。合理做法是每 100~256 个短小 ID 归入一个分片桶，或者直接拆成独立的 `user:{id}` 顶层键。
2. 一方面编码转换是单向不可逆的，运行中的键不会回退；另一方面 `CONFIG SET` 只对之后新建或重新写入的键生效，已存在的键除非被删除重建或通过 RDB 重载/迁移重写，否则编码保持原样。

## 官方参考

- [Redis · OBJECT ENCODING 命令](https://redis.io/docs/latest/commands/object-encoding/)
- [Redis · 内存优化与紧凑编码指南](https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/memory-optimization/)
