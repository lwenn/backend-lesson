---
id: fuzz
title: 模糊测试与业务不变量
summary: 如何让测试自动寻找意外的请求数量组合？
---

## 从业务不变量推导断言

> 工作目录：在 GoTicket 工程根目录操作，测试文件位于 `internal/ticket/event_test.go`。

表驱动测试覆盖的是开发者“已经想到的边界”（如 `0`、`1`、`2`），而模糊测试（Fuzzing）会根据覆盖率反馈不断变异输入，主动寻找开发者没想到的极端组合（如负数溢出、`math.MaxInt` 边界或异常编码字符）。

写好 Fuzz 测试的关键是找准**业务不变量（Invariant）**：对任意初始库存 `stock >= 0` 的 `Event`，成功预订后剩余库存必须恰好等于 `stock - qty`，失败时库存必须纹丝不动；而且当且仅当 `qty > 0 && qty <= stock` 时才能成功。相比只检查“剩余库存不能小于 0”，这条双向等价不变量还能立刻抓出“不管什么输入一律返回错误”的偷懒实现。

## 动手验证：编写与运行 FuzzReserve

把下面的 `FuzzReserve` 追加到 [Go 基础课](#read/go) 建立的 `internal/ticket/event_test.go` 中：

```go internal/ticket/event_test.go
func FuzzReserve(f *testing.F) {
	// 1. 添加初始种子语料（Seed Corpus）
	f.Add(1, 1)
	f.Add(5, 0)
	f.Add(5, -1)

	// 2. 模糊测试执行体：参数只能是 Go fuzz 支持的基础类型
	f.Fuzz(func(t *testing.T, stock, qty int) {
		if stock < 0 {
			t.Skip()
		}
		e := Event{Stock: stock}
		err := e.Reserve(qty)

		wantOK := qty > 0 && qty <= stock
		if wantOK != (err == nil) {
			t.Fatalf("stock=%d qty=%d: wantOK=%v err=%v", stock, qty, wantOK, err)
		}
		expectedLeft := stock
		if wantOK {
			expectedLeft -= qty
		}
		if e.Stock != expectedLeft {
			t.Fatalf("stock=%d qty=%d: got left=%d, want %d", stock, qty, e.Stock, expectedLeft)
		}
	})
}
```

使用 Go 原生 Fuzzing 时要注意两个核心规则：

- **参数类型限制**：`f.Fuzz` 回调函数除第一个参数 `t *testing.T` 外，其余参数只支持有限的内置基础类型：`string`、`[]byte`、`int`/`int8`/`int16`/`int32`/`int64`、`uint`/`uint8`..`uint64`、`float32`/`float64`、`bool`、`rune`、`byte`。它不能直接接收自定义 `Event` 结构体，因此这里传入 `stock, qty int` 并在函数内部组装 `Event`。
- **种子语料与失败落盘机制**：`f.Add(...)` 声明的种子在平时跑普通 `go test ./...` 时也会作为确定用例执行。一旦通过 `-fuzz=FuzzReserve` 开启变异探索并触发失败，Go 工具链会自动尝试把导致失败的输入缩小（Minimize）到最简单的值，并将这条失败语料持久化保存到 **`internal/ticket/testdata/fuzz/FuzzReserve/<hash>`** 文件中。此后任何开发人员或 CI 只要执行普通的 `go test ./...`，都会自动重放 `testdata/fuzz/` 里的全部历史失败语料，使其永久沉淀为回归测试用例。

## 独立练习

在工程根目录执行 `go test ./internal/ticket -fuzz=FuzzReserve -fuzztime=10s`。接着试着把 `event.go` 中允许买最后一张的判断 `qty > e.Stock` 故意改错成 `qty >= e.Stock`，重新执行一次测试，观察 Go 会报出哪个最小失败输入并生成什么文件。

## 参考解答

把判断改成 `qty >= e.Stock` 后，种子 `f.Add(1, 1)` 已经命中相等边界，运行 `go test` 会立刻在 `1, 1` 上失败。如果某次失败是由变异出的复杂输入（如 `stock=8421, qty=8421`）触发，Fuzz 引擎通常会先把它缩减成更小的等值样本后写入 `internal/ticket/testdata/fuzz/FuzzReserve/`；修复代码后再次跑 `go test ./internal/ticket` 即可验证通过，同时保留该语料文件提交进 Git 防止未来回归。Fuzz 适合纯逻辑、状态机和解析编解码函数，不适合在里面直接发网络请求或写共享数据库。

## 官方参考

- [Go · 模糊测试指南（Go Fuzzing）](https://go.dev/doc/security/fuzz/)
