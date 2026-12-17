---
id: kafka
title: Kafka 分区、消费组与位点
summary: 对比 RabbitMQ 推队列与 Kafka 拉日志模型，掌握分区物理存储、消费组互斥广播、ISR 与 acks=all 可靠性及自动提交陷阱。
extra: true
---

## 追加日志拉模型 vs 队列推模型

学习完 RabbitMQ 后，再看 Kafka 最关键的思维转换是：**RabbitMQ 是「消息队列（推模式）」——消息被确认后即从队列删掉；Kafka 是「分布式追加日志（拉模式）」——消息按序写进磁盘分段文件，消费者自己维护读到哪一行（Offset），读完并不会删除日志**。

```text Kafka 追加日志拉模型 vs RabbitMQ 队列推模型
RabbitMQ（推模式 + 消费即删）：
  Producer ──▶ Exchange ──▶ Queue [m1, m2] ──(Push)──▶ Worker (Ack 后 m1 从队列移除)

Kafka（分区追加日志 + 消费组独立拉取）：
  Producer ──▶ Topic: orders
                 ├── Partition 0: [0:order42] [1:order42] [2:order44] ◀──(Pull, offset=2)── 消费组 A（出票）
                 └── Partition 1: [0:order43] [1:order45]             ◀──(Pull, offset=0)── 消费组 B（报表，互不干扰）
```

## Partition 物理存储：为什么能跑出极致吞吐

传统数据库随机写盘受限于磁头寻道或 SSD 随机写放大，而 Kafka 把每个 Topic 拆分成多个独立的 **Partition（分区）**，每个分区底层是一组分段追加的物理文件，把磁盘顺序写的吞吐压榨到极致：

```text 单个 Partition 内部的分段文件与稀疏索引定位
  Partition 0 目录：
    ├─ 00000000000000000000.log      (分段数据文件，只允许在尾部追加写入！写满 1GB 切下一段)
    ├─ 00000000000000000000.index    (稀疏偏移索引：每 4KB 记一条 offset → 物理文件字节位置)
    └─ 00000000000000000000.timeindex(时间戳索引：支持按“昨天 14:00”回放定位)

  查找 offset=1050 流程：二分搜索 .index 找到最近基准 (offset=1000 → pos=40960) ──▶ 顺着 .log 顺序读几 KB 命中！
```

- **顺序写盘 + Page Cache**：生产者写消息只往活跃 `.log` 末尾顺序追加，借助操作系统页缓存（Page Cache）批量异步刷盘，吞吐轻松超越随机写数十倍。
- **零拷贝发送（`sendfile`）**：消费者拉取数据时，操作系统内核直接把 Page Cache 数据页送进网卡驱动缓冲区，完全跳过「内核态 → 用户态 JVM/Go 内存 → 内核态」的反复拷贝与上下文切换。
- **分区有序边界**：将 `order_id` 作为消息 Key 时，只要分区数不变，同一笔订单的事件就会稳定落入同一个 Partition。**Kafka 只保证单个分区内严格有序，跨分区没有全局顺序**。

## Consumer Group：组内互斥分摊 vs 组间独立广播

Kafka 用一套统一的 Consumer Group 模型，同时满足「竞争扩容」和「多下游广播」两种架构需求：

- **组内互斥分摊**：同一个 `group.id` 内，每个分区同一时刻只能分配给**唯一一个**消费者实例。例如 Topic 有 4 个分区：启动 2 个实例则每人负责 2 个分区；启动 4 个实例则 1 人 1 个达到最大并发；**若启动 6 个实例，多出的 2 个会彻底闲置空转**。因此单组最大并发度受限于分区总数。
- **组间独立广播**：出票组与报表组使用不同的 `group.id`，双方拥有完全独立的位点（Offset）。出票组消费到 `1000` 时，报表组仍可以从 `0` 开始重新回放昨天整天的数据，只要消息仍在主题的保留窗口（`retention.ms`，默认 7 天）内。

## ISR 与 `acks` 可靠性组合矩阵

为防止单台 Broker 宕机丢数据，每个分区有一个 Leader 负责读写，以及若干 Follower 从 Leader 拉取同步日志。**与 Leader 保持同步（在滞后时间阈值内的副本集合）称为 ISR（In-Sync Replicas）**。生产端 `acks` 与服务端 `min.insync.replicas` 的配合决定了持久性上限：

| 生产端 `acks` | 服务端 `min.insync.replicas`（3 副本例） | 写入语义与故障后果 | 适用场景 |
| --- | --- | --- | --- |
| `acks=0` | 任意 | 发出网络包即算成功，不等待 Broker 回包；网络丢包直接静默丢失 | 可容忍丢失的边缘埋点 |
| `acks=1` | 任意 | Leader 写入本机 Page Cache 即回成功；若同步给 Follower 前 Leader 断电，**已确认订单永久丢失** | 一般监控日志 |
| `acks=all`（`-1`） | `1`（默认值，有隐患！） | 当所有 Follower 都离线时，ISR 只剩 Leader 自己，`acks=all` 自动退化为 `acks=1` | 不建议核心交易保留默认值 `1` |
| `acks=all`（`-1`） | **`2`**（黄金生产组合） | 至少 Leader + 1 个 Follower 写入才算成功；若两台宕机 ISR 不足 2 个，Broker 拒绝新写入报错，宁可短时拒单也不丢数据 | **订单、支付与核心交易流水** |

## 警惕 `enable.auto.commit` 自动提交的丢重双坑

Kafka 客户端默认配置 `enable.auto.commit=true`（后台定时器默认每 5 秒自动提交一次上一次 `Poll` 拉取到的最大 Offset）。在业务开发里，这个默认开关会同时制造**丢消息**和**重复消费**两个严重事故：

```text enable.auto.commit=true（每 5s 自动提交）的丢消息与重复消费时间线
场景 A（丢消息）：
  t=0s: Poll 拉取 [40, 41, 42] 丢进本地协程池异步写库
  t=5s: 定时器自动提交 offset=43！──▶ t=6s: 协程处理 41 失败或进程 OOM 被杀！──▶ 重启从 43 读，41 永久丢失！

场景 B（重复消费）：
  t=0s: Poll 拉取 [40, 41, 42] ──▶ t=2s: 40, 41, 42 全部成功写库 ──▶ t=4s: 进程崩溃（未到 5s 自动提交窗口！）
  重启后从旧位点 40 重新拉取，40~42 全部再消费一遍！
```

因此生产环境必须**关闭自动提交（`enable.auto.commit=false`）**，待业务数据库事务真正提交后再手动推进位点；若单分区内开启了多协程并发处理，只能提交**连续已完成的最大前缀**（例如 `40`、`42` 完成而 `41` 仍在处理时，最多只能提交 `41`，具体写法见[下一节再均衡与位点提交](#read/rebalance)），并配合数据库去重表兜底幂等。

## 官方参考

- [Kafka · 快速启动指南](https://kafka.apache.org/41/getting-started/quickstart/)
- [Kafka · 分区、副本与 ISR 设计原理](https://kafka.apache.org/41/design/design/)
- [Kafka · 运维与主题命令行参考](https://kafka.apache.org/41/operations/basic-kafka-operations/)
