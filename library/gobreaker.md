---
name: gobreaker
category: 微服务与治理
level: 进阶
summary: 按调用结果在关闭、打开与半开间切换。
repo: https://github.com/sony/gobreaker
docs: https://pkg.go.dev/github.com/sony/gobreaker/v2
related:
- breaker
- retry-budget
---

## 在 GoTicket 中的职责

按下游操作共享熔断器。ReadyToTrip 确定触发条件，Timeout 控制打开持续时间，MaxRequests 限制半开探测。只统计应归因到依赖的故障。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/sony/gobreaker/v2
go doc github.com/sony/gobreaker/v2
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"errors"
	"fmt"
	"github.com/sony/gobreaker/v2"
)

func main() {
	cb := gobreaker.NewCircuitBreaker[int](gobreaker.Settings{Name: "payments", ReadyToTrip: func(c gobreaker.Counts) bool { return c.ConsecutiveFailures >= 2 }})
	for i := 0; i < 3; i++ {
		_, e := cb.Execute(func() (int, error) { return 0, errors.New("timeout") })
		fmt.Println(cb.State(), e)
	}
}
```

第一次调用返回 timeout，熔断器仍然关闭，允许下一次调用。连续第二次失败后进入打开状态。第三次会直接得到熔断器的拒绝错误。把计数器放在传给 Execute 的函数里，循环三次后它应只增加两次。排查下游错误率时要把这两次失败和一次本地拒绝分开。

## 选型与排错

若每个请求新建实例就不会累计失败。调用本身仍需超时控制；熔断无法自动取消已经执行的请求。
