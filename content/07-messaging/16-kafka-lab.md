---
id: kafka-lab
title: 用 Kafka 重放订单事件
summary: 用一个本地 Kafka 4.1 测试节点验证消费组进度，避免直接重置已有消费组。
isMilestone: true
extra: true
---

## 创建主题并写入三条记录

按官方 Quick Start 启动本地节点，在发行包根目录执行。下面假定监听 localhost:9092，单副本仅供本机练习。每行第一处英文冒号分隔订单键与事件值。

```sh Kafka · 终端 A
bin/kafka-topics.sh --bootstrap-server localhost:9092 --create \
  --topic goticket.orders.lab --partitions 3 --replication-factor 1
printf '42:created\n42:issued\n43:created\n' | \
  bin/kafka-console-producer.sh --bootstrap-server localhost:9092 \
  --topic goticket.orders.lab --property parse.key=true --property key.separator=:
```

创建的是三个独立分区。前两条记录都使用键 42，观察它们是否落到同一个分区且 created 在 issued 前。43 也可能恰好被映射到相同分区。验证时不要要求不同键一定分开，也不要依据多个分区混合显示的行顺序判断全局先后。

## 消费并查看组位点

让消费者保持运行，等待一次自动提交。另开终端执行最后一行。再把组名改成新的 report-lab 重跑消费者，观察独立读取。

```sh Kafka · 终端 A 和 B
bin/kafka-console-consumer.sh --bootstrap-server localhost:9092 \
  --topic goticket.orders.lab --group issue-lab --from-beginning \
  --property print.key=true --property print.partition=true --property print.offset=true
# 终端 B
bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 --describe --group issue-lab
```

按分区逐行核对输出。CURRENT-OFFSET 是组已经提交的下一读取位置，LOG-END-OFFSET 是日志末端位置，两者之差是这里观察的 LAG。停掉消费者后继续发送，末端位置会上升，组位点暂时不动。重启原组和启动新组时分别记录第一条读到的位置。

## 容易忽略的细节

- 已有消费组有有效提交位置时，--from-beginning 不会自动覆盖它。控制台自动提交仅用于观察现象，业务 Worker 需要按处理结果提交。
- 用一个全新的练习组从头读取，再用刚才的组重启。两个组读取同一主题却从不同位置开始，因为进度按消费组、主题和分区分别保存。比较结果前还要确认早期记录仍在保留期内。

## 验收清单

- [ ] 同一订单的两次事件位于同一分区且先后正确。 <!-- id:ckafka-lab_1 -->
- [ ] 两个新组都读到三条消息，能解释 CURRENT-OFFSET 与 LAG。 <!-- id:ckafka-lab_2 -->
- [ ] 暂停消费者后继续生产，恢复消费并记录追平时间。 <!-- id:ckafka-lab_3 -->

## 官方参考

- [Kafka · 快速启动](https://kafka.apache.org/41/getting-started/quickstart/)
- [Kafka · 设计](https://kafka.apache.org/41/design/design/)
- [Kafka · 运维命令](https://kafka.apache.org/41/operations/basic-kafka-operations/)
