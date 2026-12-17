---
id: test-double
title: Fake、Stub 与 Mock 的边界
summary: 测试下单时需要启动全部依赖吗？
---

## 先看 5 种测试替身的边界

> 工作目录：本课代码在临时独立目录（如 `/tmp/double-demo`）保存为 `main.go` 并执行 `go run .`，对应业务边界为 GoTicket 中服务层与仓储接口之间的解耦。

测试业务服务时，为了不启动真实数据库、短信网关或支付渠道，常会给接口提供测试替身（Test Double）。工程里经常把所有替身统称为“Mock”，但不同替身的复杂度与维护成本差异很大，选错类型会让测试变得脆弱：

| 替身类型 | 核心特征 | 是否有工作逻辑/状态 | 在 GoTicket 中的典型用途 |
| --- | --- | --- | --- |
| Dummy | 只为了满足函数签名，实际不会被调用 | 无 | 传入 `nil` 或空日志器占位 |
| Stub | 返回事先写死的固定结果或错误 | 无 | 模拟仓储超时 `context.DeadlineExceeded` 或售罄错误 |
| Spy | 在 Stub 基础上记录调用次数与实参，供事后断言 | 仅记录调用日志 | 断言非法下单数量（`<= 0`）绝不触发 `CreateOrder` |
| Mock | 预先声明期望的调用次数、参数与顺序，不符即报错 | 按预设规则校验交互 | 严格验证某步必须调用第三方客户端且仅调一次（慎用顺序绑定） |
| Fake | 真正可工作的轻量内存实现 | 有（如内存 `map`） | `MemoryOrderRepo`：写入订单后，幂等重放能读回同一条记录 |

只对**有业务意义的外部副作用**做调用次数约束（例如“参数非法时绝不能扣款或落库”），不要把内部重构会改动的调用顺序写死在 Mock 断言里。

## 动手验证：Fake（MemoryOrderRepo）vs Stub/Spy

下面在同一个示例里把真正的 **Fake（`MemoryOrderRepo`）** 与 **Stub + Spy（`StubRepo`）** 明确分开：前者维护内存状态以验证“先写入、后重放能取回同一订单”；后者固定返回 `ErrDBTimeout` 并统计 `Calls` 次数，验证数量 `0` 在参数检查阶段就被拦截，根本不会打到仓储。

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）：

```go main.go
package main

import (
	"errors"
	"fmt"
)

var (
	ErrQuantity  = errors.New("invalid quantity")
	ErrDBTimeout = errors.New("db timeout")
)

type Order struct {
	ID  string
	Qty int
}

type OrderRepo interface {
	SaveIfAbsent(key string, qty int) (Order, error)
}

// MemoryOrderRepo 是 Fake：用内存 map 模拟幂等写入与读回行为。
type MemoryOrderRepo struct {
	byKey map[string]Order
}

func NewMemoryOrderRepo() *MemoryOrderRepo {
	return &MemoryOrderRepo{byKey: make(map[string]Order)}
}

func (m *MemoryOrderRepo) SaveIfAbsent(key string, qty int) (Order, error) {
	if existing, ok := m.byKey[key]; ok {
		return existing, nil
	}
	o := Order{ID: fmt.Sprintf("ord-%d", len(m.byKey)+1), Qty: qty}
	m.byKey[key] = o
	return o, nil
}

// StubRepo 是 Stub + Spy：固定返回预设错误，同时记录调用次数。
type StubRepo struct {
	Err   error
	Calls int
}

func (s *StubRepo) SaveIfAbsent(key string, qty int) (Order, error) {
	s.Calls++
	return Order{}, s.Err
}

func PlaceOrder(key string, qty int, repo OrderRepo) (Order, error) {
	if qty <= 0 {
		return Order{}, ErrQuantity
	}
	return repo.SaveIfAbsent(key, qty)
}

func main() {
	// 1. 用 Fake 验证业务状态：同一幂等键重复提交应返回同一订单
	fake := NewMemoryOrderRepo()
	fmt.Println(PlaceOrder("k-1", 2, fake))
	fmt.Println(PlaceOrder("k-1", 2, fake))

	// 2. 用 Stub+Spy 验证错误传播与拦截：qty=0 不应触发仓储，qty=1 应透传错误
	stub := &StubRepo{Err: ErrDBTimeout}
	fmt.Println(PlaceOrder("k-2", 0, stub))
	fmt.Println(PlaceOrder("k-2", 1, stub))
	fmt.Println("stub calls:", stub.Calls)
}
```

运行后会看到：前两次调用 `fake` 都返回 `ord-1`，说明内存 Fake 忠实复现了幂等语义；而在 `stub` 实验中，`qty=0` 直接返回 `invalid quantity`，只有 `qty=1` 触发了一次 `SaveIfAbsent` 并透传 `db timeout`，因此 `stub calls` 恰好为 `1`。

## 独立练习

如果把 `PlaceOrder` 的调用顺序改成先调 `repo.SaveIfAbsent` 再校验 `qty <= 0`，上面的 `stub.Calls` 会变成多少？另外，即便 `MemoryOrderRepo` 全部测试通过，为什么仍不能证明生产代码能正确处理 PostgreSQL 的唯一键冲突？

## 参考解答

如果先调仓储再校验数量，`qty=0` 也会打穿到仓储，导致 `stub.Calls` 变成 `2`（测试能立刻抓出“非法请求误写库”的 Bug）。内存 `MemoryOrderRepo` 通过只代表业务层逻辑与错误透传正确；PostgreSQL 的真实 `23505` 唯一约束冲突、事务失败后连接必须 `Rollback` 才能复用，以及多实例间的行锁隔离，都必须交给真实数据库集成测试验证。

## 官方参考

- [Go · 测试注释与替身命名规范](https://go.dev/wiki/TestComments)
- [Martin Fowler · Test Double 分类解析](https://martinfowler.com/bliki/TestDouble.html)
