---
id: wiring
title: 构造函数与依赖注入
summary: 如何在不启动数据库的情况下测试场次查询？
---

## 组合根管理生命周期

依赖注入的关键在于对象从哪里得到它要调用的能力。若库存判断函数在内部读取环境变量、创建连接再执行 SQL，测试一个售罄分支也需要真实数据库。把查询抽成一个函数参数后，调用者能选择生产查询或测试替身，判断本身无需变化。

main 创建连接池，再构造仓储、服务和处理器。业务只声明所需能力，测试传入函数实现。这样测试能注入确定的失败，生产环境则能共享连接池。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"context"
	"errors"
	"fmt"
)

type Lookup func(context.Context, int64) (int, error)

func available(ctx context.Context, get Lookup) (bool, error) {
	n, e := get(ctx, 42)
	return n > 0 && e == nil, e
}
func main() {
	fake := func(context.Context, int64) (int, error) { return 0, errors.New("timeout") }
	fmt.Println(available(context.Background(), fake))
}
```

available 需要一个能接受上下文和场次号的函数。示例传入的函数总是返回超时，不涉及网络。再尝试返回 3 和 nil，检查成功路径。真实应用在启动时创建连接池，并把使用该池的方法传入。关闭时先等依赖它的请求退出，再由创建者统一释放连接池。

## 独立练习

把 fake 改成返回 0,nil。为什么两种结果都不能下单，HTTP 响应却应该不同？

## 参考解答

第一种无法取得库存，必须保留故障原因；第二种查询成功且确实售罄。把二者都缓存成售罄会在依赖恢复后继续误导用户。

## 官方参考

- [go.dev](https://go.dev/doc/effective_go)
