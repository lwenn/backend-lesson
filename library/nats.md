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

## 选型与排错

在本地启动 nats-server 后预期收到 42。将订阅延后到发布之后再比较。Core NATS 发布成功不能证明客户端已经收到，可靠交付需另设确认和补查机制。
