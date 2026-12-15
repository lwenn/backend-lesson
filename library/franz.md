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

## 选型与排错

构造成功仅表明配置可用。联调时在有期限的上下文里 Ping，再在 PollFetches 后检查分区错误并处理，确认落库后提交。需要显式控制协议功能时可重点评估这个客户端。
