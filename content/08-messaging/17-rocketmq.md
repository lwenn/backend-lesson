---
id: rocket
title: RocketMQ 消息类型与消费重试
summary: 对比 RocketMQ 5.x 存算分离 Proxy 架构与 Kafka 差异，详解四类 Topic、16 级重试阶梯及 Push/Simple 消费模型。
extra: true
---

## RocketMQ 5.x 存算分离架构 vs Kafka 差异

相比 Kafka 专注大数据日志流、把分片和重试退避交给业务自己封装的设计，Apache RocketMQ 在交易电商领域提供了丰富的开箱即用业务语义。在 RocketMQ 5.x 中，客户端不再直接直连底层存储节点，而是通过轻量化 gRPC 统一接入无状态的 **Proxy 网关**：

```text RocketMQ 5.x 存算分离架构 vs 存储物理结构对比
RocketMQ 5.x 通信拓扑：
  Producer (Go gRPC SDK) ──┐
                           ├──▶ Proxy（协议接入、流控、鉴权、重平衡托管）◀── 路由发现 ── NameServer
  Consumer (Go gRPC SDK) ──┘           │
                                       ▼
                                  Broker（单节点所有 Topic 混写进同一个 CommitLog！）

存储差异对比：
  Kafka Broker    ──▶ 每个 Topic 的每个 Partition 对应独立物理文件（Topic 过多时随机写盘严重退化）
  RocketMQ Broker ──▶ 全节点所有 Topic 顺序追加进单一 CommitLog + 异步构建轻量 ConsumeQueue（物理偏移索引）
                      └─ 万级 Topic 依然保持近乎纯顺序磁盘写！
```

同时，无状态 Proxy 层接管了消费进度托管、流量控制和重平衡，大幅简化了 Go 等多语言客户端实现复杂事务和定时消息的门槛。

## 四类 Topic 消息类型与适用场景

RocketMQ 5.x 强制实行「一个 Topic 只承载单一消息类型」，建 Topic 时就必须按业务语义准确选型：

| Topic 消息类型 | 核心机制与关键属性 | 适用业务场景 | 使用约束与避坑要点 |
| --- | --- | --- | --- |
| **普通消息（Normal）** | 高并发负载均衡投递，无跨消息先后承诺 | 开票公告、短信通知、异步日志分析 | 吞吐最高，消费端仍需按业务 `msg_id` 幂等去重 |
| **顺序消息（FIFO）** | 生产时指定 `MessageGroup`（ShardingKey，如 `order_id`），同组路由同一队列串行消费 | 同一订单的创建 → 支付 → 取消状态流转 | 某笔订单异常持续重试会阻塞同队列后面其他订单；发送端也必须按序发送，且需防热点 `MessageGroup` 打爆单队列 |
| **定时/延时消息（Delay）** | 设置 `DeliveryTimestamp` 支持任意未来时间点精确投递 | 15 分钟未付自动关单、延迟优惠券过期提醒 | 消费端拿到消息时仍须查库校验状态与 `expires_at`，防积压晚到误关单 |
| **事务消息（Transaction）** | 先发对消费者不可见的**半消息** → 写本地库 → 提交/回滚 → 超时未决时 Broker 主动**事务回查** | 下单写订单表与发送出票通知的跨系统最终一致 | 必须实现幂等且只读的回查接口核对本地事务状态；消费者端依然要有去重表 |

```text RocketMQ 事务消息（两阶段提交 + 异常回查）流转时序
  Producer ──1. 发半消息(Half，消费者不可见)──▶ Broker
     │
     ├─ 2. 执行本地数据库事务（建订单 + 扣库存）
     ├─ 3. 上报 Commit / Rollback ──▶ Broker（Commit 后半消息变可见，投递给消费者）
     │
     └─ 若步骤 3 前进程崩溃 ──▶ Broker 超时触发 4. 事务回查 ──▶ Producer 查本地订单表返回最终 Commit/Rollback
```

## 16 级默认重试阶梯、死信队列与两类重试

交易处理遇到下游第三方票务接口短暂抖动时，直接原地 `for` 循环死等会把消费线程池卡死。RocketMQ 为 `PushConsumer` 内置了无序消息消费重试与死信隔离机制：

- **16 级默认延迟重试阶梯**：当消费函数返回错误时，消息会被投递进该消费组专属的 `%RETRY%<group>` 重试主题，默认按 **`10s → 30s → 1m → 2m → 3m → 4m → 5m → 6m → 7m → 8m → 9m → 10m → 20m → 30m → 1h → 2h`** 阶梯退避重投（注意：顺序消息失败时为了保持顺序，不会进阶梯重试主题，而是在客户端本地按短间隔原地重试）。
- **死信队列（`%DLQ%<group>`）**：当同一条消息连续超过最大重试次数（默认 16 次）仍未成功，系统判定为毒丸消息，自动转入死信队列持久化保留（默认 3 天），触发运维报警后由人工修复数据或代码再重新灌回。

此外必须分清**发送重试**与**消费重试**：生产者发送遇网络超时时，Broker 可能已写入 CommitLog 只是回包丢了，SDK 自动重试会产生两条内容一样但 Broker `MessageId` 不同的消息；而消费重试是同一条 `MessageId` 被多次投递。排障日志必须同时打印业务 `msg_id`、底层 `MessageId` 和 `DeliveryAttempt`。

## 对比 PushConsumer 与 SimpleConsumer

| 维度 | `PushConsumer` | `SimpleConsumer` |
| --- | --- | --- |
| **拉取与并发控制** | SDK 托管长轮询拉取、内部并发线程池与心跳 | 业务代码主动调用 `Receive` 控制每次拉取数量与并发 |
| **超时与续期** | 自动按 16 级阶梯重投 | 拉出后进入**不可见时间（Invisible Duration）**，超时未 `Ack` 自动重现；慢任务可主动调接口续期 |
| **典型适用场景** | 常规出票、通知推送等短平快异步任务 | 耗时波动极大（几秒到几分钟）、需要精细背压和可控并发的重任务 |

## 延时消息也会晚到

假设订单 `42` 在 14:00 创建（状态 `PENDING`）、14:15 过期，但用户在 14:14 已付款出票。若 14:15 附近同时涌入几十万笔定时关单消息，14:16 才被消费到，Worker 绝不能盲目把消息到达当成「此刻应该关单」，必须在事务内重新校验 `WHERE id = $1 AND status = 'PENDING' AND expires_at <= now()`，按影响行数决定是否返还库存，并保留定期兜底扫表任务防止定时服务异常遗漏。

## 官方参考

- [RocketMQ · 顺序消息与 MessageGroup](https://rocketmq.apache.org/zh/docs/featureBehavior/03fifomessage/)
- [RocketMQ · 定时与延时消息](https://rocketmq.apache.org/zh/docs/featureBehavior/02delaymessage/)
- [RocketMQ · 消费重试与死信策略](https://rocketmq.apache.org/zh/docs/featureBehavior/10consumerretrypolicy/)
