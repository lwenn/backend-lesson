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

## 选型与排错

仅在独立练习 Redis 上运行，检查 demo 队列的 scheduled 状态。Worker 要显式消费该队列。若更关心可回放的长期业务事件，可选择日志型消息系统。
