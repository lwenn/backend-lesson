---
id: go
title: Go 语言基础与第一个测试
summary: 先掌握服务端最常用的 Go 核心语法（结构体、指针、切片、映射、错误处理），再把库存规则写进可测试的方法。
---

## 服务端最常用的 Go 核心语法

在写业务逻辑之前，先对齐 Go 中最常影响服务端代码的几个基础规则，避免后面读代码时一头雾水：

| 概念 | 写法示例 | 为什么在服务端很重要 |
| --- | --- | --- |
| 导出可见性 | `Reserve`（公开） vs `stock`（包内私有） | 首字母大写才能被其他包调用，或被 `encoding/json` 序列化 |
| 结构体与指针 | `e := &Event{Stock: 10}` | 传递结构体默认拷贝整份值；要修改原对象或避免大对象拷贝时传指针 `*Event` |
| 切片与映射 | `s := []int{1, 2}`、`m := map[int]int{}` | 切片是动态长度序列，映射是键值对；未初始化的 `nil` map 不能直接写入，需先 `make` |
| 多返回值与错误 | `val, err := do()` | Go 没有异常抛栈，用最后一个返回值 `error` 显式表达失败，调用后必须立即检查 `err != nil` |

特别注意方法的**接收者类型**：`func (e Event) Remaining() int` 使用值接收者，读取的是副本；`func (e *Event) Reserve(qty int) error` 使用指针接收者，才能真正修改外部传入的 `Event.Stock`。

## 把库存约束写进方法

新建目录 `internal/ticket`。先用 `errors.New` 定义两种可区分的错误值（称为“哨兵错误”），这样上层调用者就能分辨“参数错了（以后再试也错）”和“票卖光了（业务冲突）”。

```go internal/ticket/event.go
package ticket

import "errors"

var ErrQuantity = errors.New("invalid quantity")
var ErrSoldOut = errors.New("not enough stock")

type Event struct {
	Stock int
}

func (e *Event) Reserve(qty int) error {
	if qty <= 0 {
		return ErrQuantity
	}
	if qty > e.Stock {
		return ErrSoldOut
	}
	e.Stock -= qty
	return nil
}
```

顺着 `Reserve` 的分支手算一次：初始库存 2，先请求 0 张，参数不合法，返回 `ErrQuantity`，库存保持 2；再请求 2 张，扣减后为 0；最后请求 1 张，应得到 `ErrSoldOut`，库存仍是 0。**所有可能失败的检查都排在修改状态之前**，这让调用者能明确失败时对象绝不会被改坏。

## 表驱动测试

Go 内置测试工具，测试文件名必须以 `_test.go` 结尾，测试函数以 `Test` 开头并接收 `*testing.T`。在同一个包中创建测试文件，执行 `go test ./internal/ticket -v`。“表驱动测试”就是把多组输入和预期输出放进一个结构体切片，用 `for` 循环配合 `t.Run` 统一验证。

```go internal/ticket/event_test.go
package ticket

import "testing"

func TestReserve(t *testing.T) {
	cases := []struct {
		name string
		qty  int
		left int
		err  error
	}{
		{"last", 1, 0, nil},
		{"invalid", 0, 1, ErrQuantity},
		{"sold out", 2, 1, ErrSoldOut},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := Event{Stock: 1}
			err := e.Reserve(tc.qty)
			if err != tc.err || e.Stock != tc.left {
				t.Fatalf("got err=%v stock=%d, want err=%v stock=%d", err, e.Stock, tc.err, tc.left)
			}
		})
	}
}
```

每行用例都重新创建 `Event{Stock: 1}`，避免前一个成功用例消耗后一个用例的库存。断言时既要检查返回的错误，也要检查剩余库存。试着把 `>` 改成 `>=` 再运行测试，你会立刻看到 `last` 用例失败（最后一张票卖不出去）。如果只断言错误而漏查 `e.Stock`，方法即使在失败分支误扣了库存也会蒙混过关。

## 把练习扩展成一批订单

现在尝试用切片 `[]int` 和映射 `map[int]int` 写一个批量下单函数 `ProcessOrders(stock map[int]int, reqs []OrderReq) []int`：

```go 起始练习骨架（可补充到 event.go）
type OrderReq struct {
	EventID int
	Qty     int
}

// ProcessOrders 返回所有失败请求在 reqs 中的下标
func ProcessOrders(stock map[int]int, reqs []OrderReq) []int {
	var failed []int
	for i, req := range reqs {
		left := stock[req.EventID]
		if req.Qty <= 0 || req.Qty > left {
			failed = append(failed, i)
			continue
		}
		stock[req.EventID] = left - req.Qty
	}
	return failed
}
```

例如场次 7 初始有 3 张，依次请求 2、2、1。第一笔扣减后剩 1 张，第二笔失败且不改变余量，第三笔成功。最终汇总为场次 7 剩 0 张，失败下标列表为 `[1]`。记录下标而不是数量，是因为两条数量相同的请求失败时，只有下标能精确区分是哪一笔。

## 容易忽略的细节

- 这里先用 `err == tc.err` 直接比较哨兵错误；当错误在多层调用间被包装（wrap）后，直接 `==` 会失效，第 6 节会介绍 `errors.Is` 来沿错误链穿透比对。
- 上面的代码只处理串行请求。当两个并发请求同时读到库存 1 时，仍可能各自通过检查并双双报告成功——我们将在后面的并发章节专门解决进程内锁与跨实例数据库事务问题。

## 官方参考

- [Go · 编写测试教程](https://go.dev/doc/tutorial/add-a-test)
- [Go · Effective Go 语法惯例](https://go.dev/doc/effective_go)
