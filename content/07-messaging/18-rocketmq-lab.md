---
id: rocket-lab
title: 复现 RocketMQ 事务回查
summary: 对照发件箱模式，验证生产者在本地提交后未能通知 Broker 时，消息如何恢复。
isMilestone: true
extra: true
---

## 准备局部实验

按文末 Docker 与 Go 示例启动 5.x 测试环境，确认 Proxy 端点与客户端配置相符。以下命令在 Broker 的 bin 目录执行，集群名按实际修改。事务主题与普通主题分开。 名称服务默认示例为 localhost:9876，若使用容器网络请改为实际 NameServer 地址。

```sh RocketMQ · 创建事务主题
sh mqadmin updateTopic -n localhost:9876 -c DefaultCluster -t GoTicketTx -a +message.type=TRANSACTION
```

半消息在代理中已经有记录，但普通消费者还看不到。生产者随后执行本地业务事务，再通知代理让消息可见或撤销。若本地决定已经持久化、第二次通知却丢失，代理可以向生产者发起回查。这就是本节要复现的中断点。

## 为回查保存一份可查询的结果

发送半消息，再执行本地事务，把业务 ID 和事务结果持久化。正常情况按结果提交或回滚半消息。模拟提交结果未送达时，让在线生产者的检查器从主库查询，避免按本地内存猜测。

```text 回查伪代码
# 检查器逻辑示意，按实际 Go SDK 映射返回类型
check(tx_key):
    state = read_durable_transaction_result(tx_key)
    if state == committed: return COMMIT
    if state == rolled_back: return ROLLBACK
    return UNKNOWN
```

回查可能由另一台实例接到。用 tx_key 查询共享交易库，已确认提交才返回 COMMIT。数据库连接失败表示本次无法判断，应保留 UNKNOWN 并等待后续核实。超过平台回查期限仍没有结论时，需要由业务对账任务追踪该笔订单。

## 容易忽略的细节

- 回查有次数和时间限制，未知状态不能无限等待。对超时记录设计告警和人工对账。此实验单独替换发件箱链路，避免同时发两条业务消息。
- 如果回查遇到数据库超时，暂时无法区分订单从未创建和已提交但读不到。先记为未知并保留本次查询证据。恢复后按同一业务编号对照订单、消息和出票结果，再决定是否补发。

## 实验：对比三种状态

1. 以同一业务模板分别准备已提交、已回滚和暂时未知的本地事务。
2. 测试时在已提交分支跳过主动二次确认，保留生产者在线响应检查。记录回查时间和消费者首次可见时间。
3. 恢复未知记录的状态，检查后续回查与最终业务结果。

## 验收清单

- [ ] 已提交事件可见，回滚事件不可见。 <!-- id:crocket-lab_1 -->
- [ ] 能用日志对应半消息、事务键、回查和消费结果。 <!-- id:crocket-lab_2 -->
- [ ] 同一事件重复处理不会再次出票。 <!-- id:crocket-lab_3 -->

## 官方参考

- [RocketMQ · Docker 部署](https://rocketmq.apache.org/zh/docs/quickStart/02quickstartWithDocker/)
- [事务消息](https://rocketmq.apache.org/zh/docs/featureBehavior/04transactionmessage/)
- [Go · 事务示例](https://github.com/apache/rocketmq-clients/blob/master/golang/example/producer/transaction/main.go)
