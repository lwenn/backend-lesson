---
name: kafka-go
category: 消息与任务
level: 选修
summary: 用 Reader 和 Writer 处理 Kafka 事件。
repo: https://github.com/segmentio/kafka-go
docs: https://pkg.go.dev/github.com/segmentio/kafka-go
related:
- rebalance
- kafka-lab
---

## 在 GoTicket 中的职责

消费组模式下选择 FetchMessage 和 CommitMessages 分离获取与提交。以场次或订单为分区键，明确需要保持顺序的最小范围。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/segmentio/kafka-go
go doc github.com/segmentio/kafka-go
```

## 接入片段

```go
// reader 为带 GroupID 的 *kafka.Reader
m,err:=reader.FetchMessage(ctx)
if err!=nil{return err}
if err=saveOnce(ctx,m.Value);err!=nil{return err}
return reader.CommitMessages(ctx,m)
```

消费组提交的是每个分区下一次应该从哪里继续读。假设同一分区的 10 和 11 两条消息并发处理，11 先成功并提交，随后进程在保存 10 前退出，重启可能从 12 开始。示例逐条保存再提交，扩展并发时要保证同一分区内只越过连续完成的消息。

## 选型与排错

故障实验放在 saveOnce 与提交之间。相同分区提交较大位点会越过前面的消息。串行消费较容易验证，若要并行，维护每分区完成水位。与 franz-go 比较时核对所需协议特性。
