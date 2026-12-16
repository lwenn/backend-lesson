---
id: go
title: Go 语言基础与第一个测试
summary: 用一条库存规则练习结构体、方法、指针、错误处理和测试。先在内存里把规则写清楚。
---

## 把库存约束写进方法

新建目录 `internal/ticket`。用值接收者适合读取副本，修改原库存需要指针接收者。用可识别的错误区分无效数量与库存不足，便于在 HTTP 层映射为不同状态码。

```go internal/ticket/event.go
package ticket

import "errors"

var ErrQuantity = errors.New("invalid quantity")
var ErrSoldOut = errors.New("not enough stock")

type Event struct{ Stock int }

func (e *Event) Reserve(qty int) error {
    if qty <= 0 { return ErrQuantity }
    if qty > e.Stock { return ErrSoldOut }
    e.Stock -= qty
    return nil
}
```

顺着 Reserve 的分支手算一次。初始库存 2，先请求 0 张，参数不合法，库存保持 2。再请求 2 张，扣减后为 0。最后请求 1 张，应得到售罄错误，库存仍是 0。所有可能失败的检查都排在修改状态之前，这让调用者能明确失败时对象是否已经改变。

## 表驱动测试

在同一个包中创建测试文件。执行 `go test ./internal/ticket -v`。把大于改成大于等于，再运行一次，观察最后一张票为什么卖不出去。

```go internal/ticket/event_test.go
package ticket

import (
    "errors"
    "testing"
)

func TestReserve(t *testing.T) {
    for _, tc := range []struct{
        name string
        qty, left int
        err error
    }{
        {"last", 1, 0, nil},
        {"invalid", 0, 1, ErrQuantity},
        {"sold out", 2, 1, ErrSoldOut},
    } {
        t.Run(tc.name, func(t *testing.T) {
            e := Event{Stock: 1}
            err := e.Reserve(tc.qty)
            if !errors.Is(err, tc.err) || e.Stock != tc.left {
                t.Fatalf("err=%v, stock=%d", err, e.Stock)
            }
        })
    }
}
```

每行用例都重新创建 Event，避免前一个成功用例消耗后一个用例的库存。断言时既要判断返回的错误，还要检查剩余数量。试着把扣减挪到库存检查之前，观察哪些用例失败。若只断言错误，方法即使在失败时把库存扣成负数也可能通过测试。

## 把练习扩展成一批订单

用 `[]int` 保存请求数量，用 `map[int]int` 汇总每场余票。将失败的请求记录到新的切片中。试着复制一个切片并修改元素，观察共享底层数组对测试数据的影响。

例如场次 7 初始有 3 张，依次请求 2、2、1。第一笔扣减后剩 1 张，第二笔应失败且不改变余量，第三笔应成功。最终汇总为场次 7 剩 0 张，失败列表里只有第二笔。保存失败请求时同时记录它在原切片中的位置，否则两个相同的数量很难区分。

## 容易忽略的细节

- 这段代码只处理串行请求。两个协程同时修改同一个 Event 会产生数据竞争。后续要分别处理进程内并发和跨实例事务。
- 假设库存为 1，两次调用都先读到 1，就可能各自报告成功。即使最后只看到库存为 0，也不能据此断言只卖出了一张票。并发测试还要统计成功次数。

## 官方参考

- [Go · 编写测试](https://go.dev/doc/tutorial/add-a-test)
- [Go · 竞态检测](https://go.dev/doc/articles/race_detector)
