---
name: amqp091-go
category: 消息与任务
level: 必修
summary: 发布和消费 RabbitMQ 消息并管理确认。
repo: https://github.com/rabbitmq/amqp091-go
docs: https://pkg.go.dev/github.com/rabbitmq/amqp091-go
related:
- routing
- confirms
- '5.4'
---

## 在 GoTicket 中的职责

长连接上建立独立的发布和消费通道，声明与部署一致的交换机和队列。发布端开启 Confirm 并处理不可路由返回，消费端在事务提交后手动确认。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/rabbitmq/amqp091-go
go doc github.com/rabbitmq/amqp091-go
```

## 接入片段

```go
// ch 为已建立绑定的消费通道
if err:=ch.Qos(8,0,false); err!=nil{return err}
msgs,err:=ch.Consume("ticket.issue","",false,false,false,false,nil)
if err!=nil{return err}
for msg:=range msgs {
    if err:=issueOnce(msg.Body);err!=nil{return err}
    if err:=msg.Ack(false);err!=nil{return err}
}
```

同一条 TCP 连接上可以建立多个逻辑通道。这里的 8 表示在单个消费者还有 8 条消息没确认时，先暂停向它投递。`Ack(false)` 只确认当前这一条。假设订单 42 已经出票，确认却没能送达，重投后 `issueOnce` 应查到已保存的出票记录并返回成功，防止再发一张票。

## 选型与排错

在本地中断处理，确保外层关闭通道使在途消息重投。对永久错误应转入隔离路径。库不会自动替你恢复全部拓扑，重连后需重建通道、声明、绑定和订阅。
