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

## 把练习扩展成一批订单

用 `[]int` 保存请求数量，用 `map[int]int` 汇总每场余票。将失败的请求记录到新的切片中。试着复制一个切片并修改元素，观察共享底层数组对测试数据的影响。

## 容易忽略的细节

- 这段代码只处理串行请求。两个协程同时修改同一个 Event 会产生数据竞争。后续要分别处理进程内并发和跨实例事务。

## 官方参考

- [Go · 编写测试](https://go.dev/doc/tutorial/add-a-test)
- [Go · 竞态检测](https://go.dev/doc/articles/race_detector)
