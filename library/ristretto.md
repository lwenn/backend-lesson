---
name: Ristretto
category: 数据库与缓存
level: 进阶
summary: 为高频场次摘要提供有容量预算的进程内缓存。
repo: https://github.com/dgraph-io/ristretto
docs: https://pkg.go.dev/github.com/dgraph-io/ristretto/v2
related:
- hotkeys
- '3.3'
---

## 在 GoTicket 中的职责

读写路径会缓冲部分操作，频率估算与准入策略共同影响缓存结果。MaxCost 的单位由应用定义，条目成本应考虑被引用的完整对象。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/dgraph-io/ristretto/v2
go doc github.com/dgraph-io/ristretto/v2
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"github.com/dgraph-io/ristretto/v2"
)

func main() {
	c, e := ristretto.NewCache(&ristretto.Config[string, string]{NumCounters: 1000, MaxCost: 100, BufferItems: 64})
	if e != nil {
		panic(e)
	}
	defer c.Close()
	c.Set("event:42", "Show", 1)
	c.Wait()
	fmt.Println(c.Get("event:42"))
}
```

写入请求先进入缓冲区，后台再决定是否接纳以及淘汰哪些旧条目。Wait 让测试等到前面的操作处理完再读。当前空缓存和容量配置下预期读到 Show 与 true。把单个条目的成本调到超过总容量，即使等待也可能读不到值，因此业务仍然要处理未命中。

## 选型与排错

Wait 适合确定性实验，不能把每次线上写变成同步等待。Set 成功入队不保证最终常驻。跨进程共享或需要集中失效时搭配 Redis，交易库存仍从权威库确认。
