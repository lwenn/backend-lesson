---
id: db-newsql-multiraft
title: 阶段五（下）：原生分布式 NewSQL 与 Multi-Raft 高并发原理
summary: 解析 Shared-Nothing 原生分布式数据库架构，深度回答“为什么共识算法 Raft 也能扛住几十万至百万级 QPS”及工程物理边界。
---

## 原生分布式 NewSQL 架构全景

当单一核心表数据量膨胀到数十亿行 / 数十 TB、写入 TPS 突破单台顶级物理机上限，且团队被手动分库分表的跨片查询与扩容折磨得不堪重负时，就需要演进到 **Shared-Nothing 原生分布式数据库（NewSQL）**，代表产品为 **TiDB、OceanBase、CockroachDB、Google Spanner**。

以经典的 TiDB 架构为例（OceanBase 等核心原理高度同源），它通过四层解耦协作彻底打破单机物理边界：

```text 原生分布式数据库四层协作架构（以 TiDB 为例）
                  ┌──────────────────────┐         ┌────────────────────────┐
 业务 SQL ──────▶ │ 无状态 SQL 计算层     │ ◀─────▶ │ 全局调度与授时中心 (PD)  │
 (LVS / NLB)      │ (TiDB Server × N)    │  获取    │ · TSO 全局单调时间戳    │
                  └──────────┬───────────┘  路由/   │ · 监控热点与自动 Rebalance│
                             │  TSO + 2PC   TSO    └────────────────────────┘
              ┌──────────────┴──────────────┐
              ▼                             ▼ (Raft Learner 异步实时同步)
┌──────────────────────────────────┐   ┌───────────────────────────────┐
│ 行存 Multi-Raft 集群 (TiKV × M)  │   │ 独立列存 HTAP 节点 (TiFlash)  │
│ · 按主键切分 96MB Region × 数万个 │   │ · 专接复杂聚合与实时报表分析   │
│ · 每个 Region 独立 3/5 副本 Raft │   │ · 彻底隔离 TP 与 AP 资源争抢  │
└──────────────────────────────────┘   └───────────────────────────────┘
```

四层各自解决的关键痛点如下：

1. **无状态计算层**：SQL 节点不持久化业务数据，连接数打满或复杂 SQL 耗尽 CPU 时，直接水平扩容挂载负载均衡即可。
2. **Multi-Raft 分片并发写**：底层 KV 存储将数据按主键字典序切分为固定大小的连续区间（TiDB 称 **Region**，默认 96MB；OceanBase 称 **Tablet**）。每个分片独立运行 3 副本或 5 副本共识组，Leader 均匀打散到几十上百台物理机上，**并发写入随机器数近似线性增长**。
3. **全局授时（TSO）+ MVCC + 优化 2PC**：PD 内置高精度 TSO 授时服务，读操作只需携带 `start_ts` 读各分片对应的 **MVCC 多版本快照**，读写完全无锁互不阻塞；写入采用去中心化的 **Percolator 2PC 模型**（Prewrite 并发锁 Key 并选 Primary Key，Commit 只需提交 Primary Key 即宣告整个分布式事务生效），现代版本进一步引入 **Async Commit** 与单分片 **1PC** 优化大幅削减网络往返（传统 2PC 痛点见[两阶段提交](#read/two-phase)）。
4. **自动热点调度与 HTAP 隔离**：PD 监控到热点 Region 时自动触发 **Split（分裂）** 并迁移 Leader 至低负载节点，全程对业务透明；同时通过 **Raft Learner** 将行存增量实时同步到列存节点（如 TiFlash），在线交易与实时分析互不干扰。

## 核心追问：Raft 共识那么重，为什么能撑起百万 QPS？

单组原版 Raft 的写入上限确实不高（例如单 Raft 组的 `etcd` 通常在数千到 1~2 万 ops/s），因为它受限于单 Leader 串行定序、跨机网络 RTT 和磁盘 `fsync`。原生分布式数据库并没有打破物理定律，而是**把“单次请求的延迟（RT）”与“整个集群的吞吐（QPS）”彻底解耦**，通过四层工程手段把共识开销摊薄到了极致。

### 一、宏观化整为零：Multi-Raft 把单点串行变万组并行

过去 1 张 10TB 大表只有 1 个主库承接全部写入；在 Multi-Raft 下，它被自动切分成 10 万个互不重叠的 Region，每个 Region 拥有独立的 Raft Group 和 Leader：

- 不同 Key 的写入落入不同 Region，彼此毫无锁竞争，无需互相等待定序；
- 每台物理机同时既是部分 Region 的 Leader，又是另一些 Region 的 Follower。哪怕单组 Raft 只扛 5,000 TPS，50 台物理机承载数万个分散的 Raft 组，整体并发写吞吐就能轻松冲上几十万乃至百万 TPS。

### 二、微观压榨：对论文原版 Raft 的五项工业级魔改

即便拆成 Multi-Raft，若单个 Raft 组仍按论文“来一条 → 落盘 → 发 RPC → 等多数派 → 应用 → 再处理下一条”执行，单组吞吐依然极低。工业级引擎（TiKV、SOFAJRaft、OceanBase）在单组内部做了五项关键流水线改造：

```text 原版串行 Raft（上） vs 工业级 Batch + Pipeline + Parallel Append（下）
[串行 Raft]  Req1 ──▶ 落盘 ──▶ RPC ──▶ 等 ACK ──▶ Apply ──▶ 才能处理 Req2（大量空等 RTT！）

[工业流水线]
  Req1..100 ─▶ 打包 Batch1 ─┬─(Parallel Append)─▶ Leader 顺序写 LSM WAL
                            └───────────────────▶ Pipeline 立即连续发送 Batch1, Batch2, Batch3...
                                                    └─▶ 多数派 ACK 提交后 ──▶ Async Apply 线程池异步写 KV
```

1. **Batch（组提交）**：将亚毫秒窗口内到达的几十上百条并发写打包成一个 Batch，只发起**一次网络 RPC** 与**一次磁盘 `fsync`**，单条请求的落盘与网络成本骤降两个数量级。
2. **Pipeline（流水线并发发送）**：Leader 发出 `Batch 1` 后绝不傻等 Follower 返回 ACK，直接把 `Batch 2`、`Batch 3` 连续推入网络管道，像传送带一样填满网络带宽。
3. **Parallel Append（主从并行落盘）**：Leader 把日志写往本地磁盘的**同一瞬间**，异步把日志发往 Follower，让主从磁盘 `fsync` 与网络传输完全重叠，直接砍掉近一半提交延迟。
4. **Async Apply（共识与应用解耦）**：多数派确认日志持久化（`Committed`）后逻辑上即已生效，将日志真正写入底层 KV 引擎交给独立 **Apply 线程池异步执行**，不阻塞 Raft 主线程推进后续共识。
5. **底层 LSM-Tree 纯顺序写**：抛弃传统 B+ 树原地随机修改数据页，Raft WAL 与 KV 引擎（如 RocksDB）均采用 **Append-Only 纯顺序写**，配合 NVMe SSD 榨干硬件 IOPS。

### 三、防“万组反噬”：避免海量 Raft 组把自己拖垮

单台物理机同时跑 1 万个 Raft 组，若每组起一个线程、每 100ms 发一次心跳，上下文切换和网络小包风暴瞬间就能打爆机器。工业界靠三项设计消除管理开销：

- **事件驱动线程池（BatchSystem）**：绝不是“一个 Raft 组一个线程”，而是用与 CPU 核数相当的固定 Poll 线程池轮询驱动所有活跃 Region，并把同一批唤醒的多个 Region 日志合并成一次底层 `fsync`。
- **Region 休眠机制（Hibernated Regions）**：一段时间无读写流量的冷 Region 自动休眠，**彻底停止心跳广播与选举计时器**，有新请求再按需唤醒。
- **跨节点心跳与 RPC 聚合**：物理机 A 与 B 之间可能有几千个 Region 主从关系，底层通信将发往同一目标节点的心跳与日志消息合并复用在一条长连接与批量 RPC 中，杜绝小包风暴。

### 四、读链路加速：高并发读不走 Raft 日志

读多写少场景下，若读请求也要写盘走共识，QPS 根本起不来。现代 Raft 引擎对线性一致读做了三级卸载（详见[Raft 的任期与提交点](#read/raft)）：

- **ReadIndex**：Leader 不写任何日志，只记下当前 `commitIndex`，发一轮极轻量心跳确认自己仍合法后，待状态机应用到该索引直接读本地引擎返回。
- **LeaseRead（租约读）**：基于单调时钟租约机制，在租约有效期内确定不会选出新 Leader，**连心跳确认都省去**，实现零网络 RTT 强一致读（需严防时钟漂移与长 GC 停顿，见[时钟偏差与因果关系](#read/clock-skew)）。
- **Follower Read**：读热点高的 Region 允许从 Follower 发起 ReadIndex 承接读流量，将单分片读并发放大 3 ~ 5 倍。

## 坦诚的工程边界：Multi-Raft 解决不了什么？

把这套机制拆透后，必须牢记两条清醒的架构底线：

1. **高 QPS（吞吐）≠ 极低延迟（RT）**：Batch 与 Pipeline 换来的是极高**吞吐量**，但单次写入的物理延迟底线客观存在（取 TSO + 跨节点 Raft 多数派落盘 + 2PC 提交，通常在 **2ms ~ 5ms** 左右），很难像同机房单机 MySQL 或存算分离那样做到亚毫秒级。
2. **单行 / 单分片极端热点依然是死穴**：Multi-Raft 的前提是流量能被打散到足够多的 Region 上。如果 10 万 QPS 的抢票扣减全部砸向**同一张表的同一行库存记录**（全部落进同一个 Region 且抢同一把行锁），Multi-Raft 完全无能为力，性能会退化回单组 Raft 甚至更差——这类极端单点热点，依然必须靠前置 Redis 内存扣减、请求合并或队列排队来化解。

## 独立练习

1. 如果你在 TiDB / CockroachDB 中把订单表的主键直接设计为单调递增的 `BIGINT AUTO_INCREMENT`，当写入并发突然升到 5 万 TPS 时，加 10 台存储节点能缓解写入瓶颈吗？为什么？
2. 工业级 Raft 里的 **Async Apply** 会不会导致用户刚提交成功，立刻读这台 Leader 却读不到自己刚写的数据？

## 参考解答

1. 不能缓解。因为原生分布式数据库底层按主键 **Range（字典序区间）** 切分 Region，单调递增主键会让所有新插入订单永远落在**最后一个 Region** 上，无论集群加多少台机器，全部写流量依然集中打爆这一台存储节点。必须改用打散主键（如 `AUTO_RANDOM`、雪花 ID 位反转或显式 Hash 前缀）。
2. 不会。虽然写入磁盘共识完成后就异步交给 Apply 线程写入 KV 引擎，但在返回给客户端或处理后续线性一致读（`ReadIndex`）时，引擎会等待本地状态机的 `appliedIndex` 追平该笔提交的 `commitIndex` 才返回数据，从而在不阻塞后续日志共识的前提下严格守住线性一致性。

## 官方参考

- [TiDB 官方文档 · TiKV 分布式存储与 Multi-Raft 架构](https://docs.pingcap.com/zh/tidb/stable/tidb-storage/)
- [TiDB 官方文档 · 乐观/悲观事务与 Percolator / Async Commit](https://docs.pingcap.com/zh/tidb/stable/transaction-overview/)
- [SOFAJRaft · 日志复制 Pipeline 与批量提交设计](https://www.sofastack.tech/projects/sofa-jraft/overview/)
