---
name: NATS
category: 消息与任务
level: 选修
summary: 用主题分发实时通知，按需使用 JetStream 持久化。
repo: https://github.com/nats-io/nats.go
docs: https://pkg.go.dev/github.com/nats-io/nats.go
related:
- routing
- event-order
---

## 在 GoTicket 中的职责

Core NATS 适合允许错过的实时提示，离线用户靠订单查询恢复。需要离线补消费时设计 JetStream 的流、保留期和持久消费者。队列组会在成员之间分摊工作。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/nats-io/nats.go
go doc github.com/nats-io/nats.go
```

## 最小示例

先在单独终端运行 `nats-server -a 127.0.0.1`。将下面的程序保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"github.com/nats-io/nats.go"
	"time"
)

func main() {
	nc, e := nats.Connect("nats://127.0.0.1:4222")
	if e != nil {
		panic(e)
	}
	defer nc.Close()
	s, e := nc.SubscribeSync("demo.issued")
	if e != nil {
		panic(e)
	}
	if e = nc.Publish("demo.issued", []byte("42")); e != nil {
		panic(e)
	}
	m, e := s.NextMsg(time.Second)
	if e != nil {
		panic(e)
	}
	fmt.Println(string(m.Data))
}
```

先在本机启动 nats-server。订阅和发布使用同一个主题，NextMsg 等待最多一秒，应读到正文 42。再把 Publish 移到订阅之前，使用同一连接并且只发送一次，通常会等到超时。Core NATS 按发布时存在的订阅分发，订阅者上线后无法补读早先错过的通知。

## 选型与排错

Core NATS 发布成功不能证明客户端已经收到，可靠交付需另设确认和补查机制。
