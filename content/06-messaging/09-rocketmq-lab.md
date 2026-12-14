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

## 容易忽略的细节

- 回查有次数和时间限制，未知状态不能无限等待。对超时记录设计告警和人工对账。此实验单独替换发件箱链路，避免同时发两条业务消息。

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
