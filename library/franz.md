---
name: franz-go
category: 消息与任务
level: 进阶
summary: 用 Kafka 客户端控制批量拉取、分区和提交。
repo: https://github.com/twmb/franz-go
docs: https://pkg.go.dev/github.com/twmb/franz-go/pkg/kgo
related:
- kafka
- rebalance
---

## 在 GoTicket 中的职责

统计消费者从订单主题读取，按分区维护连续处理进度。手动提交时关闭自动提交，关注再均衡期间分区撤销与在途处理并发。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/twmb/franz-go/pkg/kgo
go doc github.com/twmb/franz-go/pkg/kgo
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"github.com/twmb/franz-go/pkg/kgo"
)

func main() {
	c, e := kgo.NewClient(kgo.SeedBrokers("127.0.0.1:9092"), kgo.ConsumerGroup("demo"), kgo.ConsumeTopics("orders"), kgo.DisableAutoCommit())
	if e != nil {
		panic(e)
	}
	defer c.Close()
	fmt.Println("client configured")
}
```

看到 `client configured` 表示客户端接受了配置。即使本机没有运行 Kafka，构造也可能成功。要验证连通性，在 Close 之前用有截止时间的上下文调用 `c.Ping(ctx)`。要验证消费权限和分区分配，还需真正拉取 orders 的消息，检查拉取错误并核对收到的分区与偏移量。

## 选型与排错

批量消费时，按分区跟踪写入进度，确认落库后再提交对应的偏移量。需要显式控制协议功能时可重点评估这个客户端。
