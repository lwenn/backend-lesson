---
name: Watermill
category: 消息与任务
level: 选修
summary: 把事件处理与消息传输适配器分离。
repo: https://github.com/ThreeDotsLabs/watermill
docs: https://pkg.go.dev/github.com/ThreeDotsLabs/watermill/message
related:
- outbox
- '5.4'
---

## 在 GoTicket 中的职责

Message 容纳 UUID、载荷和元数据，Router 组合处理器与中间件。把 msg_id 保留到实际业务去重表，不能因重新封装而每次生成新身份。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/ThreeDotsLabs/watermill/message
go doc github.com/ThreeDotsLabs/watermill/message
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"github.com/ThreeDotsLabs/watermill/message"
)

func main() {
	m := message.NewMessage("e42", []byte("issued"))
	m.Metadata.Set("order", "42")
	fmt.Println(m.UUID, m.Metadata.Get("order"), m.Ack())
}
```

e42 用于识别这条事件，42 用于关联业务订单。同一订单后续还可能产生退款事件，应该拥有新的事件编号。这里在内存中对消息调用 Ack，只说明对象已接受确认。要验证代理端的投递行为，还需接入具体订阅器，观察处理进程在确认前退出后消息是否会再次出现。

## 选型与排错

跨 broker 迁移要复测持久化、分区和投递语义，只有一个简单队列时直接用原生客户端更清晰。
