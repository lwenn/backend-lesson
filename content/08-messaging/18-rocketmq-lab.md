---
id: rocket-lab
title: 复现 RocketMQ 事务回查
summary: 对照发件箱模式，用本地 RocketMQ 5.x 复现「半消息已发出、本地提交后二次确认丢失」时的事务回查恢复过程。
isMilestone: true
milestoneBadge: 选修实战
extra: true
---

## 半事务消息与回查时序

RocketMQ 的事务消息把「跨本地数据库提交与发 MQ」拆成了两阶段协议：生产者先发一条普通消费者**看不见**的「半消息（Half Message）」，成功后再执行本地数据库事务，最后根据结果通知 Broker 提交或回滚。如果第二步之后进程崩溃、没能把最终结果发给 Broker，Broker 就会定期主动向在线的同组生产者发起**事务状态回查（Transaction Check）**。

```text RocketMQ 半事务消息 + 本地事务 + 事务回查时序图
  Producer                        PostgreSQL                  RocketMQ Broker              Consumer
     │                                 │                             │                        │
     ├── 1. 发送 Half Message ────────▶│(不可见)                     │                        │
     │◀─ 半消息保存成功 ───────────────┼─────────────────────────────┤                        │
     │                                 │                             │                        │
     ├── 2. BEGIN; 写订单 + 事务日志 ──▶│                             │                        │
     │      COMMIT 成功                │                             │                        │
     │                                 │                             │                        │
     ├── 3. 二次确认 Commit ──X(进程崩溃/丢包，未送达 Broker)         │                        │
     │                                 │                             │                        │
     │◀─ 4. 超时未决，Broker 发起回查 ─┼─────────────────────────────┤                        │
     ├── 5. 反查 transaction_log ─────▶│                             │                        │
     │◀─ 查到 COMMITTED ───────────────┘                             │                        │
     ├── 6. 回复 Commit ───────────────┼────────────────────────────▶│ 投递消息使之可见 ─────▶│
```

## 准备局部实验环境

按照文末 Docker 快速启动指南拉起 RocketMQ 5.x（包含 NameServer、Broker 与 Proxy），确认 Proxy 地址（默认 `localhost:8081`）和 NameServer 地址（默认 `localhost:9876`）与 Go 示例配置相符。事务消息必须使用专用 Topic（`TRANSACTION` 类型），不能与普通消息混用。以下命令在 Broker 容器内或发行包 `bin` 目录执行，集群名按实际配置修改：

```sh RocketMQ · 创建事务主题
sh mqadmin updateTopic -n localhost:9876 -c DefaultCluster -t GoTicketTx -a +message.type=TRANSACTION
```

## 为回查保存一份可查询的事实

注意：发起事务回查的可能是另一个刚刚重启或扩容出来的同组生产者实例，因此**回查函数绝不能查本地内存 Map**，而必须查询共享数据库中的持久状态（例如直接查 `orders` 表是否存在，或在同事务中落一张 `tx_log(tx_key PRIMARY KEY, status)` 事务记录表）。

```text 回查检查器逻辑示意
check(tx_key):
    state = read_durable_transaction_result(tx_key)
    if state == committed:
        return COMMIT
    if state == rolled_back:
        return ROLLBACK
    // 数据库超时或本地事务尚未落盘：返回 UNKNOWN，等待 Broker 下轮继续回查
    return UNKNOWN
```

如果连接数据库超时，无法区分「订单从未创建」还是「已提交但暂不可读」，必须老实返回 `UNKNOWN` 而不能猜 `ROLLBACK`，否则会把一笔已经收款成功的订单消息误删。超过最大回查次数仍未解决的记录，需要转入业务对账工单排查。

## 容易忽略的细节

- **事务消息与发件箱模式二选一**：本实验专门用来理解中间件层如何通过反向回查兜底双写一致；在 GoTicket 主线业务中已采用 PostgreSQL 事务发件箱，切勿在同一业务里同时发两套消息。
- **消费端去重依然必需**：即使 Broker 确保提交后的消息最终可见，网络投递阶段仍可能重复投递，消费者必须继续沿用 `msg_id` 唯一约束防止重复出票。

## 实验：对比三种状态

1. 参照文末官方 Go 事务示例，分别构造「本地事务提交」「本地事务回滚」和「本地结果未知（模拟挂起）」三条分支，并把 `tx_key` 持久化到交易库表。
2. 在「已提交」分支刻意注释或跳过主动二次确认，保持生产者进程在线响应回查，观察并记录 Broker 发起回查的时间以及消费者首次看到消息的时间。
3. 将「未知」记录更新为已提交或已回滚，观察下一轮回查后消息被正式投递或彻底丢弃的最终结果。

## 验收清单

- [ ] 已提交事件可见，回滚事件不可见。 <!-- id:crocket-lab_1 -->
- [ ] 能用日志对应半消息、事务键、回查和消费结果。 <!-- id:crocket-lab_2 -->
- [ ] 同一事件重复处理不会再次出票。 <!-- id:crocket-lab_3 -->

## 官方参考

- [RocketMQ · Docker 快速部署指南](https://rocketmq.apache.org/zh/docs/quickStart/02quickstartWithDocker/)
- [RocketMQ · 事务消息原理与回查机制](https://rocketmq.apache.org/zh/docs/featureBehavior/04transactionmessage/)
- [RocketMQ · Go 客户端事务消息示例](https://github.com/apache/rocketmq-clients/blob/master/golang/example/producer/transaction/main.go)
