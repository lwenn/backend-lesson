---
name: x/sync
category: 微服务与治理
level: 必修
summary: 并发执行有关联的任务并传播首个错误。
repo: https://github.com/golang/sync
docs: https://pkg.go.dev/golang.org/x/sync/errgroup
related:
- waitgroup
- context
- fanout
---

## 在 GoTicket 中的职责

errgroup.WithContext 创建会随首个错误或 Wait 返回而取消的上下文。用 SetLimit 限制活跃任务，子任务自己检查取消信号，按固定索引保存结果。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get golang.org/x/sync/errgroup
go doc golang.org/x/sync/errgroup
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"context"
	"errors"
	"fmt"
	"golang.org/x/sync/errgroup"
)

func main() {
	g, ctx := errgroup.WithContext(context.Background())
	g.SetLimit(2)
	g.Go(func() error { return errors.New("price unavailable") })
	g.Go(func() error { <-ctx.Done(); return ctx.Err() })
	fmt.Println(g.Wait())
}
```

两个任务共用派生上下文。第一个报告价格服务不可用，组立即取消上下文，第二个任务收到 Done 后退出。Wait 等所有任务结束，返回最先记录的 `price unavailable`。如果第二个任务一直阻塞且从不检查取消信号，Wait 仍然要等它结束。

## 选型与排错

Wait 后不可用派生上下文继续查询。允许部分成功时显式收集每个任务结果；只需要等待结束时标准 WaitGroup 足够。
