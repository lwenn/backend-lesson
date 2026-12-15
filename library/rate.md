---
name: x/time/rate
category: 微服务与治理
level: 必修
summary: 用本地令牌桶控制进入速率与突发容量。
repo: https://github.com/golang/time
docs: https://pkg.go.dev/golang.org/x/time/rate
related:
- limits
- '3.4'
- design-peak
---

## 在 GoTicket 中的职责

Allow 立即判定，Wait 按 Context 等待，Reserve 可检查预计延迟。按路由或资源分配预算时，对动态键的数量也要设上限。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get golang.org/x/time/rate
go doc golang.org/x/time/rate
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"golang.org/x/time/rate"
	"time"
)

func main() {
	l := rate.NewLimiter(2, 3)
	t := time.Now()
	for i := 0; i < 4; i++ {
		fmt.Println(l.AllowN(t, 1))
	}
	fmt.Println(l.AllowN(t.Add(500*time.Millisecond), 1))
}
```

## 选型与排错

前三个通过，第四个拒绝，半秒后恢复一个令牌。多副本要分配总额度或使用集中策略，长任务还需限制在途数量。
