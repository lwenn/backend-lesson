---
name: RocketMQ Go Client
category: 消息与任务
level: 选修
summary: 在 RocketMQ 5.x 集成发布、消费与事务回查。
repo: https://github.com/apache/rocketmq-clients
docs: https://rocketmq.apache.org/docs/sdk/02go/
related:
- rocket
- rocket-lab
---

## 在 GoTicket 中的职责

区分使用 Proxy 的新版本客户端与旧版接口，按部署形态选择 SDK。事务检查器要用稳定业务编号查询本地事务记录，不能单靠进程内变量判断。

## 最小实验

```sh
go get github.com/apache/rocketmq-clients/golang/v5
go doc github.com/apache/rocketmq-clients/golang/v5.NewProducer
```

`go doc` 能显示构造函数时，只验证了 SDK 已可供本地代码引用。理解事务消息时，设想订单已落库，但生产者在通知消息系统提交前退出。消息系统此后可能发起回查。另一台实例也要能凭订单键找到同一条事务结果，才能决定让消息可见、回滚或稍后再查。

## 选型与排错

先按官方 quickstart 配好测试主题与端点，发送一条带订单键的普通消息，验证消费后再演练半消息回查。连接失败先核对客户端协议和 Proxy 监听地址。
