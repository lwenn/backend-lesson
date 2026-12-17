---
id: kafka-lab
title: 用 Kafka 重放订单事件
summary: 用单节点 Docker Kafka（KRaft 模式）验证同 Key 分区顺序、多消费组独立进度与 LAG 追平过程。
isMilestone: true
milestoneBadge: 选修实战
extra: true
---

## 用 Docker 启动单节点 Kafka 并写入事件

如果本地尚未安装 Kafka 发行包，可以直接用官方 Apache Kafka 镜像（KRaft 无 ZooKeeper 模式）一键拉起练习节点，监听宿主机 `localhost:9092`（单副本仅供本地实验）：

```sh 终端 · 启动单节点 Kafka 4.x（KRaft）
docker run -d --name goticket-kafka -p 9092:9092 apache/kafka:4.0.0
```

容器就绪后，通过 `docker exec` 进入容器调用内置脚本创建 3 分区主题 `goticket.orders.lab`，并按「冒号前为订单 Key、冒号后为事件内容」的格式写入三条记录（如果本机直接解压了 Kafka 发行包，也可省略 `docker exec -i goticket-kafka` 前缀直接执行 `bin/...`）：

```sh Kafka · 终端 A：创建主题并生产三条带 Key 记录
docker exec -i goticket-kafka /opt/kafka/bin/kafka-topics.sh \
  --bootstrap-server localhost:9092 --create \
  --topic goticket.orders.lab --partitions 3 --replication-factor 1

printf '42:created\n42:issued\n43:created\n' | \
  docker exec -i goticket-kafka /opt/kafka/bin/kafka-console-producer.sh \
  --bootstrap-server localhost:9092 \
  --topic goticket.orders.lab --property parse.key=true --property key.separator=:
```

观察输出结果：`42:created` 与 `42:issued` 拥有相同的 Key `42`，它们一定落在同一个分区内且 `created` 在 `issued` 之前。`43` 可能落到另一个分区，也可能因为哈希碰撞恰好分到同一分区，因此不要假设不同 Key 必然分入不同分区，也不要按控制台多分区交错打印的顺序判断全局先后。

## 消费并观察组位点（LAG）

接下来启动消费组 `issue-lab` 从头读取并打印每条消息的分区与 Offset，另开终端 B 查看消费组滞后量（`LAG`）。确认完后把 `--group` 换成全新的 `report-lab` 再跑一遍，观察两个消费组如何互不干扰地独立重放历史日志：

```sh Kafka · 终端 A 与终端 B：消费并查看 LAG
# 终端 A：以 issue-lab 组从头消费（读完后可按 Ctrl+C 停止，再换 --group report-lab 重试）
docker exec -it goticket-kafka /opt/kafka/bin/kafka-console-consumer.sh \
  --bootstrap-server localhost:9092 \
  --topic goticket.orders.lab --group issue-lab --from-beginning \
  --property print.key=true --property print.partition=true --property print.offset=true

# 终端 B：查看各分区 CURRENT-OFFSET、LOG-END-OFFSET 与 LAG
docker exec -it goticket-kafka /opt/kafka/bin/kafka-consumer-groups.sh \
  --bootstrap-server localhost:9092 --describe --group issue-lab
```

对照终端 B 输出的每一行：`CURRENT-OFFSET` 是消费组已提交的下一读取位置，`LOG-END-OFFSET` 是分区日志的末端位置，两者之差即为 `LAG`。先停止终端 A 的消费者，再用终端 A 命令行继续生产 5 条新消息，此时查看终端 B 会看到 `LOG-END-OFFSET` 与 `LAG` 同步增加；随后重启 `issue-lab` 消费者，它会接着上次提交的位置继续往后拉取，直到 `LAG` 归零。

## 容易忽略的细节

- 只要某消费组已经提交过有效 Offset，`--from-beginning` 就不会再从 0 重放；只有全新的组（如 `report-lab`）或显式使用 `--reset-offsets` 才会重新从头读取。
- 控制台消费者默认周期自动提交位点，只适合快速排查现象；真实业务 Worker 必须在 PostgreSQL 事务成功后再手动提交连续完成前缀的 Offset。

## 验收清单

- [ ] 同一订单的两次事件位于同一分区且先后正确。 <!-- id:ckafka-lab_1 -->
- [ ] 两个新组都读到三条消息，能解释 CURRENT-OFFSET 与 LAG。 <!-- id:ckafka-lab_2 -->
- [ ] 暂停消费者后继续生产，恢复消费并记录追平时间。 <!-- id:ckafka-lab_3 -->

## 官方参考

- [Kafka · 快速启动指南](https://kafka.apache.org/41/getting-started/quickstart/)
- [Kafka · 核心设计原理](https://kafka.apache.org/41/design/design/)
- [Kafka · 运维与主题命令](https://kafka.apache.org/41/operations/basic-kafka-operations/)
