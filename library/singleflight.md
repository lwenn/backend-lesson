---
name: singleflight
category: 数据库与缓存
level: 必修
summary: 在单进程内合并同一键的在途请求。
repo: https://github.com/golang/sync
docs: https://pkg.go.dev/golang.org/x/sync/singleflight
related:
- '3.3'
- design-cache
---

## 在 GoTicket 中的职责

Group.Do 只复用同键且仍在执行的调用结果。第一个调用完成后键会释放，因此应在回调内再次检查缓存，并将得到的可共享对象视为只读。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get golang.org/x/sync/singleflight
go doc golang.org/x/sync/singleflight
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"golang.org/x/sync/singleflight"
)

func main() {
	var g singleflight.Group
	n := 0
	f := func() (any, error) { n++; return n, nil }
	for i := 0; i < 2; i++ {
		v, _, shared := g.Do("event:42", f)
		fmt.Println(v, shared)
	}
}
```

## 选型与排错

两次串行调用得到 1 和 2，证明它不保存历史结果。合并键要包含影响可见性的维度。DoChan 可让等待者独立取消，后台查询仍需要自己的超时。
