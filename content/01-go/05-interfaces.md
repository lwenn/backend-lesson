---
id: interfaces
title: 接口、方法集与有类型的 nil
summary: 可选的通知器还未初始化，为什么通过接口判断却显示可用？
---

## 动态类型仍在

接口值同时携带动态类型和值。把空指针装进接口后，类型信息仍存在。若方法访问接收者字段便可能 panic。接口应由调用方按所需行为定义，构造函数显式返回初始化错误。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"fmt"
)

type Notifier interface{ Send() }
type Mail struct{}

func (*Mail) Send() {}
func main() {
	var m *Mail
	var n Notifier = m
	fmt.Println(m == nil, n == nil)
	n = nil
	fmt.Println(n == nil)
}
```

## 独立练习

把方法接收者改成值，分别试验 Mail{} 和 &Mail{} 能否赋给接口。为什么原版 Mail{} 编译失败？

## 参考解答

输出 true false 和 true。指针方法只属于 *Mail 的方法集，值方法同时属于两者。可寻址变量上调用方法时的自动取址不会扩展接口赋值的方法集。用 var _ Notifier = (*Mail)(nil) 在编译期验证。

## 官方参考

- [go.dev](https://go.dev/ref/spec#Method_sets)
