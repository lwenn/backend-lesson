---
name: Asynq
category: 消息与任务
level: 必修
summary: 基于 Redis 调度延迟任务和失败重试。
repo: https://github.com/hibiken/asynq
docs: https://pkg.go.dev/github.com/hibiken/asynq
related:
- delayed-tasks
- retry-queue
---

## 在 GoTicket 中的职责

构造带稳定订单号的关单任务，指定首次执行时间与最大重试。调度成功只代表任务已入队。处理函数需重新查询支付状态，保证重试不会重复退票。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/hibiken/asynq
go doc github.com/hibiken/asynq
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"github.com/hibiken/asynq"
	"time"
)

func main() {
	c := asynq.NewClient(asynq.RedisClientOpt{Addr: "127.0.0.1:6379"})
	defer c.Close()
	t := asynq.NewTask("demo:expire", []byte(`{"order_id":42}`))
	info, err := c.Enqueue(t, asynq.Queue("demo"), asynq.ProcessIn(time.Minute), asynq.MaxRetry(3))
	fmt.Println(info, err)
}
```

生产者只把任务类型、订单号和计划执行时间交给 Redis。即使入队成功，一分钟后订单也不会自行关闭。还要有订阅 demo 队列的工作进程为 `demo:expire` 注册处理函数。让买家在第 50 秒付款，处理函数执行时再检查订单状态，只有仍待支付且已过期的订单才允许释放库存。

## 选型与排错

仅在独立练习 Redis 上运行，检查 demo 队列的 scheduled 状态。Worker 要显式消费该队列。若更关心可回放的长期业务事件，可选择日志型消息系统。
