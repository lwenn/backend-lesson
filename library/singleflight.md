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

这里两次 Do 依次执行，第一次返回时在途记录已经移除，预期依次打印 `1 false` 和 `2 false`。想观察共享结果，可以让第一次计算等待一个通道，用 DoChan 为同一个键登记第二次调用，再释放通道。检查两个结果是否一致，以及计算函数是否只执行了一次。

## 选型与排错

合并键要包含影响可见性的维度。DoChan 可让等待者独立取消，后台查询仍需要自己的超时。
