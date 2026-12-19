---
id: db-newsql-multiraft
title: 阶段五（下）：原生分布式 NewSQL 与演进选型
summary: 解析 Shared-Nothing 原生分布式数据库（TiDB / OceanBase）的 Multi-Raft 写入流水线、多层读扩展与物理上限，建立全阶段终极选型矩阵。
---

## 原生分布式架构全景（Shared-Nothing）

当单一核心业务表的数据量逼近**数十亿行 / 数十 TB**、单库写入 TPS 突破顶级单机物理极限，且手工分库分表的跨片查询与扩容成本已难以承受时，架构进入阶段五的另一条路线——**原生分布式数据库（NewSQL / Shared-Nothing）**，代表产品包括 **TiDB、OceanBase、CockroachDB、Google Spanner**。

以典型的 TiDB 架构为例（OceanBase 等同类系统在核心原理上高度同源），它通过四层协作将自动分片、跨片 ACID 事务与高可用容灾全部封装进数据库内核：

```diagram 原生分布式 NewSQL（Shared-Nothing）Multi-Raft 与读写卸载架构
newsql-multiraft-architecture
```

1. **无状态 SQL 计算层**：不持久化业务数据，前端挂 LVS/NLB 负载均衡。连接数打满或复杂 SQL 计算吃紧时，水平增加计算节点即可秒级分担，也可以将部分计算节点隔离为专用只读入口。
2. **Multi-Raft 自动分片存储层**：底层 KV 存储将数据按主键字典序自动切分为固定大小的连续区间（TiDB 称 **Region**，默认 96MB；OceanBase 称 **Tablet**）。每个分片独立运行 3 副本或 5 副本 **Raft / Paxos** 共识组，Leader 均匀分散在几十上百台存储节点上。
3. **全局授时（TSO）+ MVCC + 优化 2PC**：全局调度中心（PD / Placement Driver）内置高精度授时服务（TSO）分配全局单调时间戳。读请求携带 `start_ts` 读取各分片对应的 **MVCC 多版本快照**，读写完全无锁；写事务采用去中心化的 **Percolator 2PC 模型**（Prewrite 并发锁 Key 并选定 Primary Key，Commit 只需提交 Primary Key 即宣告全局生效），现代版本进一步引入 **Async Commit** 与单分片 **1PC** 大幅削减跨节点网络往返。
4. **自动热点调度与 HTAP 隔离**：PD 持续监控各 Region 的 QPS 与容量，热点自动触发 **Split（分裂）** 并迁主至低负载机器；同时通过非投票的 **Raft Learner** 将行存增量实时同步至独立列存节点（如 TiFlash），彻底隔离在线交易（TP）与实时聚合分析（AP）。

## 共识层高吞吐写入原理

原版论文中的单组 Raft 写入上限通常仅在数千到 1~2 万 ops/s，受限于单 Leader 串行定序、跨机 RTT 与磁盘 `fsync`。原生分布式数据库能支撑几十万乃至百万级 QPS，核心在于**将单次请求延迟（RT）与集群总吞吐（QPS）彻底解耦**，通过三层工程优化压榨硬件极限：

1. **宏观 Multi-Raft 化整为零**：将一张 10TB 大表切成数万个互不重叠的 Region，每个 Region 拥有独立 Raft 组与 Leader。不同 Key 的写入落在不同 Region 上毫无锁竞争，每台物理机同时承载部分 Region 的 Leader 与另一些 Region 的 Follower，总写吞吐随存储节点数近似线性放大。
2. **微观单组 Raft 五项流水线改造**：
   - **Batch（组提交）**：将亚毫秒窗口内到达的几十上百条写入打包成一个 Batch，共享**一次网络 RPC 与一次磁盘 `fsync`**，单条成本骤降两个数量级。
   - **Pipeline（流水线并发发送）**：Leader 发出 `Batch 1` 后不等 ACK，持续将后续 Batch 推入网络管道填满带宽。
   - **Parallel Append（主从并行落盘）**：Leader 写本地日志的同时异步发送给 Follower，网络传输与磁盘刷盘完全重叠。
   - **Async Apply（共识与应用解耦）**：多数派确认 `Committed` 后即推进后续共识，把写入底层 KV 状态机交由独立 Apply 线程池异步完成。
   - **底层 LSM-Tree 顺序写**：WAL 与状态机存储（如 RocksDB）全链路采用 Append-Only 纯顺序写，消除随机 I/O。
3. **控制海量 Raft 组的管理开销**：绝不采用“一 Region 一线程”，而是以与 CPU 核数相当的事件驱动线程池（**BatchSystem**）轮询驱动活跃 Region 并合并刷盘；冷 Region 自动进入**休眠（Hibernated Regions）**停止心跳；同一对物理机间数千个 Region 的心跳与日志复用到统一长连接与批量 RPC 中，杜绝小包风暴。

## 多层级读扩展机制与真实物理天花板

为了支撑大规模读并发，原生分布式数据库在存储层构建了四级由强到弱的读卸载路径（线性一致读底层原理可回顾[Raft 的任期与提交点](#read/raft)）：

| 读扩展机制 | 核心原理 | 一致性级别 | 适用场景 |
| --- | --- | --- | --- |
| **Region 分片打散** | 数据与内存 Cache 均匀分布至多台存储节点 | 线性一致 | 海量数据整体总读吞吐随节点线性扩展 |
| **Leader ReadIndex / LeaseRead** | 不写 Raft 日志，靠轻量心跳确认或单调时钟租约直接读本地引擎 | 线性一致 | 常规高并发强一致点查 |
| **Follower Read** | Follower 向 Leader 批量请求 ReadIndex 确认最新提交点后读本地 | 线性一致 | 单分片读并发放大 3 ~ 5 倍，盘活备副本算力 |
| **Raft Learner + Stale Read** | 非投票只读副本不增大写 Quorum；MVCC 历史快照读（`AS OF TIMESTAMP`）校验本地 Safe-TS 直接返回 | 最终一致 | 跨机房读、HTAP 报表，完全绕开 TSO 与 Leader 实现零 RTT 读 |

但原生分布式并非物理意义上的“无限扩展”，在超大规模生产中依然存在三条客观天花板：

1. **单行 / 单 Region 极端热点依然是死穴**：Multi-Raft 依赖流量能打散到不同 Region。若 10 万 QPS 的抢票扣减或热点读全部砸向**同一张表的同一行**，写入会退化回单组 Raft 锁竞争，读取也无法靠无限加 Learner 解决（Leader 日志扇出出口网卡带宽会瞬间打满）。极端单点热点仍必须前置 **Redis + L1 本地缓存**或排队削峰化解。
2. **单次事务物理延迟下限（高吞吐 ≠ 亚毫秒低延迟）**：跨分片写入绕不开“取 TSO + 跨节点 Raft 多数派落盘 + 2PC 提交”的网络 RTT，单次写 RT 通常在 **2ms ~ 5ms**，难以匹敌同机房单机或存算分离的亚毫秒延迟。
3. **全局授时（TSO）与 Leader ReadIndex 开销**：强一致读写均依赖 TSO 授时（尽管支持批量聚合与 Local TSO 优化）与 Leader 协调，只有允许数秒延迟的 `Stale Read` 能完全绕开中心节点。

## 终极选型矩阵与原生分布式避坑清单

把阶段四与阶段五的三种大规模方案放在同一坐标系下对比，即可清晰划定各自的最佳选型边界：

| 对比维度 | 水平分库分表（阶段四） | 云原生存算分离（阶段五·上） | 原生分布式 NewSQL（阶段五·下） |
| --- | --- | --- | --- |
| **底层范式** | 应用/中间件手动分片 + 多套单机库 | **Shared-Storage**（共享多副本存储） | **Shared-Nothing**（Multi-Raft 自动分片） |
| **单次事务延迟（RT）** | 单分片极低；跨片极差 | **极低（亚毫秒 ~ 1ms）**，无 2PC/TSO | **略高（数毫秒）**，含 TSO/Raft/2PC RTT |
| **SQL 兼容与业务侵入** | **侵入极高**（禁跨片 JOIN/深分页） | **近乎 100% 兼容**，业务零改造 | **高兼容，需规避热点与大事务** |
| **读并发与存储上限** | 依赖手工扩容与 CQRS 异构 | **百 TB 共享存储 + 秒级弹只读节点** | **PB 级存储 + 自动 Rebalance / Stale Read** |
| **写并发上限** | 随物理分片数扩展 | **单主上限**（日志下推比传统快 3~5 倍） | **随节点数近似线性横向扩展** |
| **起步成本与运维** | 后期扩容与对账运维极重 | **起步极低**（小规格按量弹性） | **底座较重**（起步需多台高配物理机） |
| **最佳适用边界** | 自建 IDC 存量体系、单点 RT 极敏感 | **总量 10TB 内、单库写数万 TPS 内**（多数企业 OLTP 首选） | **单表数十亿行 / 数十 TB、写破单机极限**或需实时 HTAP |

### 上线原生分布式前必检三项适配

- **消灭自增主键尾部热点**：由于底层按主键 Range 切分 Region，单调递增的 `AUTO_INCREMENT` 主键会把全部新插入订单压到最后一个 Region 打爆单机。必须改用打散主键（如 TiDB 的 `AUTO_RANDOM`、位反转雪花 ID 或显式 Hash 前缀）。
- **严控大事务**：单条事务修改几十万行会在内存堆积大量锁并跨越数百个 Region，引发严重锁冲突与 2PC 超时，批量订正仍须拆分为每批数百至数千行的小事务。
- **按一致性需求分级读卸载**：后台列表、历史账单与商品浏览合理启用 `Follower Read` / `Stale Read`，避免把所有读流量无差别压向 Leader 与 TSO。

## 独立练习

1. 一家中型票务/电商交易库总容量 4TB，日常写入 3,000 TPS，大促峰值写 1.2 万 TPS、读 25 万 QPS，存在大量复杂多表 `JOIN`，研发团队 8 人。在「水平分库分表」、「云原生存算分离」和「自建原生分布式集群」之间应如何选型？
2. 在 TiDB / CockroachDB 中，如果一张核心订单表仍使用单调递增的 `BIGINT AUTO_INCREMENT` 主键，写入突发至 5 万 TPS 时，横向增加 10 台存储节点能否立刻缓解写入瓶颈？为什么？

## 参考解答

1. 首选**云原生存算分离（Aurora / PolarDB / TDSQL-C）+ 前置 Redis 缓存**。4TB 容量与 1.2 万峰值写 TPS 远在一台高配存算分离主库（日志下推可扛数万 TPS）的能力区间内；大促 25 万读 QPS 可由缓存与秒级弹出的只读节点轻松消化；同时保持 100% SQL 兼容，8 人团队无需承担分库分表重构或重型分布式集群的运维负担。
2. 不能缓解。底层存储按主键字典序做 Range 分片，单调递增主键会让所有新写入持续集中落在**最后一个 Region** 上，新加入的 10 台机器完全分担不到写入热点。必须将主键改造为打散分布（如 `AUTO_RANDOM`）使新写入均匀落入多个 Region。

## 官方参考

- [TiDB 官方文档 · TiKV 分布式存储与 Multi-Raft 原理](https://docs.pingcap.com/zh/tidb/stable/tidb-storage/)
- [TiDB 官方文档 · Percolator 事务模型与 Async Commit](https://docs.pingcap.com/zh/tidb/stable/transaction-overview/)
- [TiDB 官方文档 · Follower Read 与 Stale Read 读优化](https://docs.pingcap.com/zh/tidb/stable/stale-read/)
- [TiDB 官方文档 · AUTO_RANDOM 消除写入热点](https://docs.pingcap.com/zh/tidb/stable/auto-random/)
- [OceanBase 官方文档 · 多副本与读写分离架构](https://www.oceanbase.com/docs/common-oceanbase-database-cn-1000000000218020)
