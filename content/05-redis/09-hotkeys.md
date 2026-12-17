---
id: hotkeys
title: 热键、大键与拆分取舍
summary: 一台分片网络满载，整体 CPU 却很低。
---

## 频率和体积分开查：热 Key vs 大 Key

当 Redis 某个分片节点网卡出口流量被打满（例如跑满千兆或万兆带宽），但主线程 CPU 利用率却只有 20% 时，问题往往不是慢查询，而是遇到了**热 Key（Hot Key）**或**大 Key（Big Key）**。记住出口带宽公式：**出口吞吐 ≈ `QPS × 单次回包体积`**，两个维度只要有一个失控就会打爆节点：

| 问题类型 | 核心特征 | 引发的线上典型故障 |
| --- | --- | --- |
| **热 Key（Hot Key）** | 单键体积可能只有几十字节（如爆款明星演唱会 `event:42:title`），但每秒被读数十万次 | 集群流量全砸向这一个键所在的单分片，造成该分片 CPU/连接数/出口带宽飙红，其他分片却在围观 |
| **大 Key（Big Key）** | 访问频率未必高，但单个键存了几百 KB 到几十 MB（如含 5 万个座位的 JSON 或百万成员 Hash） | 每次读取独占网卡出口阻塞后续小请求；写入或 `DEL` 时卡死单线程主循环；触发淘汰或 Cluster 槽迁移时抖动超标 |

## 如何精准发现热 Key 与大 Key

生产排查严禁直接跑 `KEYS *` 或不加限制地读取全量内容，应优先用下面低影响工具逐层定位：

```sh 在不阻塞业务的前提下定位大 Key 与热 Key
# 1. 安全扫描全库各类数据结构的体积最大键（内部基于 SCAN，建议加 -i 0.01 控速）
redis-cli -i 0.01 --bigkeys

# 2. 当淘汰策略为 *-lfu 时，按 LFU 频次计数器采样访问最热的键
redis-cli --hotkeys

# 3. 精准核算某个可疑键的实际内存占用（SAMPLES 5 对集合抽样 5 个元素估算，避免全遍历）
redis-cli MEMORY USAGE demo:event:7 SAMPLES 5
```

需要注意两个实战限制：`redis-cli --hotkeys` **只在 `maxmemory-policy` 配置为 `allkeys-lfu` 或 `volatile-lfu` 时才有效**（因为只有 LFU 模式才维护访问频次计数器）；如果生产没开 LFU，通常通过在应用客户端或代理层做滑动窗口 Top-K 采样来捕获热 Key。此外，`MEMORY USAGE` 统计的是包含结构体指针和分配器对齐在内的服务器内存，网络出口压力则看真实回包字节数。

## 热 Key 与大 Key 各自的三步治理方案

针对两种截然不同的物理瓶颈，治理步骤必须对症下药：

```text 大 Key 垂直拆分与热 Key 多级打散示意图
[大 Key 治理] 拆分前: GET event:42:all (200KB JSON: 标题+价格+5万座位) ──▶ 2000 QPS = 400 MB/s!
              拆分后: ├── GET event:42:summary (2KB: 标题、价格、场馆) ──▶ 2000 QPS = 4 MB/s!
                      └── HGET/GET event:42:seats:area_A (按区域拆小块，用户点进选座才按需加载)

[热 Key 治理] 方案 A (读多优先): 应用 L1 进程内缓存 (Ristretto/BigCache, 短 TTL 3~5s) ──▶ 挡掉 95%+ Redis 访问
              方案 B (集群打散): 键名加副本后缀 event:42:copy:{0..3}，落到不同分片，读随机选一个副本
```

**大 Key 三步治理清单：**
1. **定位与评估**：通过 `--bigkeys`、`MEMORY USAGE` 和慢日志找出大于 100 KB（String）或元素超过 5,000（集合类）的大 Key。除了拖慢带宽，大 Key 在 Redis Cluster 在线扩缩容做槽迁移（`MIGRATE`）时还会导致源节点与目标节点同步卡顿超时！
2. **业务拆分与分页**：大 String 按热冷访问频率垂直拆分（详情摘要 vs 完整座位图）；大 Hash/Set 按分片后缀（如 `area_A`、`bucket_0`）水平拆小，禁止全量 `HGETALL`/`SMEMBERS`，改用 `HSCAN`/`SSCAN`/`ZRANGE` 分批拉取。
3. **非阻塞异步清理**：清理历史大 Key 时，**绝对禁止直接执行 `DEL bigkey`**（释放上百万个哈希节点会在主线程卡顿数百毫秒甚至秒级），必须改用 **`UNLINK bigkey`** 把释放内存的动作丢到后台懒释放线程，同时在配置文件打开 `lazyfree-lazy-eviction yes` 与 `lazyfree-lazy-expire yes`。

**热 Key 三步治理清单：**
1. **发现与识别**：在网关/SDK 侧维护轻量滑动窗口统计单位时间访问 Top-K 键（或利用 `--hotkeys`），提前感知瞬时飙升。
2. **引入应用 L1 本地缓存**：对读多写少的热 Key（场次标题、基础配置），直接拦截在 Go 应用进程内存中（短 TTL 3~10 秒 + 随机抖动），瞬间把单分片几十万 QPS 消化掉 95% 以上，需要即时更新时辅以 Redis `Pub/Sub` 广播剔除。
3. **多副本打散或读写分离**：如果必须走 Redis（例如极短窗口热状态），在 Cluster 下把单个 `event:42` 写为 `event:42:copy:0` ~ `event:42:copy:7` 散落到不同哈希槽和物理分片，读请求随机挑选一个副本后缀：

```go internal/cache/hotkey_replica.go
// 热 Key 多副本随机散列读取：将单分片压力均匀分摊到 N 个 Cluster 分片节点
func GetHotKeyReplica(ctx context.Context, rdb redis.UniversalClient, baseKey string, replicas int) (string, error) {
	slot := rand.IntN(replicas)
	key := fmt.Sprintf("%s:copy:%d", baseKey, slot)
	return rdb.Get(ctx, key).Result()
}
```

## 动手验证：局部字段按需读取

复用对象编码课创建的 `Hash` 键，观察整体占用与 `HMGET` 局部按需读取的差异：

```sh 检查大 Key 体积与局部字段按需读取
redis-cli HSET demo:event:7 title Show stock 10 seatmap "A1..Z99"
redis-cli TYPE demo:event:7
redis-cli MEMORY USAGE demo:event:7
redis-cli HLEN demo:event:7
redis-cli HMGET demo:event:7 title stock
```

拆分字段能大幅缩减出口带宽，但代价是业务代码需管理多个子键，且多个独立子键之间不具备跨键原子性——因此拆分的黄金法则是：**只把变化频率不同、或并非每次都一起读取的冷热字段拆开**。

## 独立练习

某场次全量座位图序列化后占 `200 KB`，每秒被详情页读取 `2,000` 次，但详情页首屏其实只展示 `2 KB` 的场次摘要（名称、时间、价格区间）。按十进制（`1 MB = 1000 KB`）估算，垂直拆分前后 Redis 的网络出口吞吐各是多少？如果此时直接用 `DEL` 删除这个包含 5 万个字段的大 Hash 会有什么风险？

## 参考解答

优化前出口带宽高达 `2000 × 200 KB = 400 MB/s`（极易打满单节点千兆甚至挤压万兆内网带宽）；垂直拆分后首屏只读摘要键，出口流量骤降到 `2000 × 2 KB = 4 MB/s`，足足下降 **100 倍**。若要删除含数万个字段的旧大 Hash，绝不能直接 `DEL`（主线程同步逐个 `free` 节点会触发严重延迟毛刺），应改用 `UNLINK` 异步释放，或先用 `HSCAN` 分批 `HDEL` 清空后再删键。

## 官方参考

- [Redis · MEMORY USAGE 内存统计](https://redis.io/docs/latest/commands/memory-usage/)
- [Redis · 大 Key 与延迟排查](https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/latency/)
- [Redis · UNLINK 异步非阻塞删除](https://redis.io/docs/latest/commands/unlink/)
