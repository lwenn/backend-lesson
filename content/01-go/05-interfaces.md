---
id: interfaces
title: 接口、方法集与有类型的 nil
summary: 先理解 Go 的隐式接口与方法集，再看清为什么未初始化的指针放进接口后，判断 == nil 却返回 false。
---

## 为什么需要接口，以及什么是方法集

假设出票后要发通知，以后可能从发邮件换成发短信。如果订单服务直接依赖具体的 `*Mail`，换渠道就要改服务代码。Go 允许**由调用方按需要定义接口**：

```go
type Notifier interface {
    Send(msg string)
}
```

只要某个类型实现了 `Send(msg string)`，就**隐式满足**了 `Notifier`，无需写 `implements`。但要分清**值类型 `T`** 和**指针类型 `*T`** 的方法集差异：

| 方法定义方式 | `T{}` 值能否赋给接口 | `&T{}` 指针能否赋给接口 |
| --- | --- | --- |
| 值接收者 `func (m Mail) Send(string)` | 可以 | 可以 |
| 指针接收者 `func (m *Mail) Send(string)` | **编译失败** | 可以 |

为了让接口实现关系在编译期就能被检查到，工程中常写一条零开销断言：`var _ Notifier = (*Mail)(nil)`，一旦方法签名改漏了，编译器直接报错。

## 接口的内部结构与“有类型的 nil”陷阱

在底层，接口值不是单个指针，而是由**动态类型（Type）和动态值（Value）**组成的二元组 `(T, V)`。只有**两者都为空**时，`n == nil` 才为 `true`！

```text 接口二元组对照
var m *Mail = nil         --> m 是空指针: m == nil 为 true
var n Notifier = m        --> n = (Type: *Mail, Value: nil)   <-- Type 非空！n == nil 为 false！
n = nil                   --> n = (Type: nil,   Value: nil)   <-- 两者都空，n == nil 才为 true
```

把值为 `nil` 的具体指针 `*Mail` 赋给接口变量 `n` 后，`n != nil` 成立；如果代码据此以为通知器可用并调用 `n.Send(...)`，就会因解引用 `m.Sender` 发生空指针 panic！同样地，返回 `error` 的函数若先声明 `var err *MyError`，在成功分支必须直接 `return nil`，而不能 `return err`。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。观察接口判空结果，以及解引用接收者字段时如何触发 panic：

```go main.go
package main

import "fmt"

type Notifier interface{ Send() }
type Mail struct{ Sender string }

var _ Notifier = (*Mail)(nil) // 编译期检查 *Mail 是否实现了 Notifier

func (m *Mail) Send() {
	fmt.Println("send from", m.Sender) // 若 m 为 nil，访问 m.Sender 会触发 panic
}

func newNotifier(enabled bool) Notifier {
	var m *Mail
	if !enabled {
		return m // 错误示范：返回了有类型的 (*Mail)(nil)！正确写法应直接 return nil
	}
	return &Mail{Sender: "noreply@goticket.local"}
}

func main() {
	n := newNotifier(false)
	fmt.Println("n == nil:", n == nil) // 输出 false！

	var clean Notifier = nil
	fmt.Println("clean == nil:", clean == nil) // 输出 true

	// 取消下面这行注释，会直接触发 nil pointer dereference panic：
	// if n != nil { n.Send() }
}
```

逐行运行会看到 `n == nil: false`。把 `newNotifier` 中的 `return m` 改成 `return nil` 后，`n == nil` 才会变成 `true`。

## 独立练习

把 `func (m *Mail) Send()` 的接收者改成值接收者 `func (m Mail) Send()`，分别测试 `var n1 Notifier = Mail{}` 和 `var n2 Notifier = &Mail{}` 能否编译通过；为什么原版 `var n1 Notifier = Mail{}` 会编译失败？

## 参考解答

把接收者改为值类型 `Mail` 后，`Mail{}` 和 `&Mail{}` **都能编译通过并赋给接口**。因为值接收者方法同时属于 `T` 和 `*T` 的方法集；而原版指针接收者 `*Mail` 的方法集不包含在值类型 `Mail` 中，虽然在普通变量 `m.Send()` 上编译器会自动取址，但这一语法糖**不会**发生在值类型向接口赋值时。

## 官方参考

- [Go · 语言规范：方法集（Method sets）](https://go.dev/ref/spec#Method_sets)
- [Go · 常见 FAQ：为什么 nil 接口值不等于 nil](https://go.dev/doc/faq#nil_error)
