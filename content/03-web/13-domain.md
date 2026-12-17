---
id: domain
title: 领域模型与状态迁移
summary: 买家点“取消订单”和后台任务“完成出票”同时发生，如何用显式状态机守住业务规则？
---

## 把业务约束写进显式状态迁移

订单在内存里不是随便改字符串的袋子，而是一个**有限状态机（Finite State Machine）**。先把合法状态和允许的流转路径画清楚：

```text GoTicket 订单状态机（终态不可逆转）
               ┌── 出票成功 Issue() ────▶ [ISSUED 已出票] (终态)
[PENDING 待出票]
               └── 买家取消 Cancel() ──▶ [CANCELLED 已取消] (终态)

禁止逆转路径:
  ISSUED    ──X──▶ CANCELLED  (不能既出了票又取消退库存)
  CANCELLED ──X──▶ ISSUED     (已取消订单不能被后台异步出票复活)
```

在三层架构的 **Domain / Service 层**，我们应该把“当前状态允许做什么”封装成对象自己的方法（例如 `order.Issue()`、`order.Cancel()`），并由单元测试覆盖每一条合法与非法路径。

同时要提前建立一个重要认知：**内存对象校验只能守住单次调用内的规则；如果两个并发请求（A 取消、B 出票）先后从数据库读到同一笔 `PENDING` 订单**，领域方法在各自内存里都会通过！因此下一模块（数据库）我们还会把起点状态作为条件写进 SQL（`WHERE id=$1 AND status='PENDING'`），让权威存储做最终裁决。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。下面的程序实现了自包含的订单领域状态机与状态迁移冲突检测：

```go main.go
package main

import (
	"errors"
	"fmt"
)

type Status string

const (
	StatusPending   Status = "PENDING"
	StatusIssued    Status = "ISSUED"
	StatusCancelled Status = "CANCELLED"
)

var ErrInvalidTransition = errors.New("invalid order state transition")

type Order struct {
	ID     int64
	Status Status
}

func (o *Order) Issue() error {
	if o.Status != StatusPending {
		return fmt.Errorf("cannot issue from %s: %w", o.Status, ErrInvalidTransition)
	}
	o.Status = StatusIssued
	return nil
}

func (o *Order) Cancel() error {
	if o.Status != StatusPending {
		return fmt.Errorf("cannot cancel from %s: %w", o.Status, ErrInvalidTransition)
	}
	o.Status = StatusCancelled
	return nil
}

func main() {
	o := &Order{ID: 1, Status: StatusPending}
	fmt.Println("issue:", o.Issue(), "status:", o.Status)
	fmt.Println("cancel after issue:", errors.Is(o.Cancel(), ErrInvalidTransition), "status:", o.Status)
}
```

运行后第一行成功转为 `ISSUED`，第二行尝试对已出票订单调用 `Cancel()`，被状态机明确拦截返回 `ErrInvalidTransition` 且状态保持 `ISSUED` 不变。

## 独立练习

如果领域方法判断合法、但提交到数据库做条件更新 `WHERE status='PENDING'` 时影响行数为 `0`，服务端该如何分辨“这是重复的出票重试”“订单已被用户取消”还是“订单压根不存在”？

## 参考解答

更新返回 `0` 行说明条件不满足，此时应重新查询该订单的当前权威状态：若已是 `ISSUED` 且属于同一幂等/出票请求，可按幂等成功处理；若已是 `CANCELLED`，则拒绝出票并返回冲突/已取消状态；若查无此单，则定位上游参数或数据缺失问题。注意通知事件必须和成功完成迁移的事务绑定，不能每次重复查到已出票就发一次通知。

## 官方参考

- [Go · Effective Go 方法与类型设计](https://go.dev/doc/effective_go#methods)
- [Martin Fowler · 领域模型模式介绍](https://martinfowler.com/eaaCatalog/domainModel.html)
