---
id: test-double
title: Fake、Stub 与 Mock 的边界
summary: 测试下单时需要启动全部依赖吗？
---

## 先选能观察的事实

Stub 返回约定结果，Fake 用内存实现一小部分行为，Mock 记录调用并验证交互。只对有业务意义的调用做约束，过细的顺序断言会让内部重构频繁破坏测试。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"errors"
	"fmt"
)

type Save func(int) error

func reserve(n int, save Save) error {
	if n <= 0 {
		return errors.New("quantity")
	}
	return save(n)
}
func main() {
	calls := 0
	fake := func(n int) error { calls++; return errors.New("db") }
	fmt.Println(reserve(0, fake))
	fmt.Println(reserve(1, fake))
	fmt.Println(calls)
}
```

## 独立练习

预计保存被调用几次？如果真实数据库存在唯一键，Fake 通过是否足以证明不会重复写？

## 参考解答

只调用一次，非法输入应在访问仓储前拒绝。Fake 可以验证错误传播；唯一冲突的具体错误、事务回滚和隔离语义都要在真实数据库上验证。

## 官方参考

- [go.dev](https://go.dev/wiki/TestComments)
