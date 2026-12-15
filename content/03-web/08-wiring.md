---
id: wiring
title: 构造函数与依赖注入
summary: 如何在不启动数据库的情况下测试场次查询？
---

## 组合根管理生命周期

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

## 独立练习

把 fake 改成返回 0,nil。为什么两种结果都不能下单，HTTP 响应却应该不同？

## 参考解答

第一种无法取得库存，必须保留故障原因；第二种查询成功且确实售罄。把二者都缓存成售罄会在依赖恢复后继续误导用户。

## 官方参考

- [go.dev](https://go.dev/doc/effective_go)
