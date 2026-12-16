---
id: fuzz
title: 模糊测试与业务不变量
summary: 如何让测试自动寻找意外的请求数量组合？
---

## 从性质推导断言

对库存大于等于零的 Event，成功预订后库存差应等于请求数量，失败不改变库存。Go fuzz 从种子变异输入，发现失败时会缩小样本并保存成回归用例。

对每个有效初始库存，先按业务规则推导预期。数量小于 1 或超过库存必须失败，其余请求必须成功且恰好扣除申请数。比起只判断库存非负，这个条件还能发现“所有请求都返回失败”的错误实现。测试中把调用前的库存单独保存，避免拿变化后的值计算预期。

## 动手验证

```go
// 添加到 internal/ticket/event_test.go
func FuzzReserve(f *testing.F) {
    f.Add(1, 1)
    f.Fuzz(func(t *testing.T, stock, qty int) {
        if stock < 0 { t.Skip() }
        e := Event{Stock:stock}
        err := e.Reserve(qty)
        valid := qty>0 && qty<=stock
        if valid != (err==nil) { t.Fatal(stock,qty,err) }
        if valid { stock -= qty }
        if e.Stock != stock { t.Fatal(e.Stock, stock) }
    })
}
```

把函数放进第一模块 ticket 包的测试文件，导入 testing。f.Add 指定从库存 1、数量 1 的边界输入开始。普通 go test 也会运行种子。开启 fuzz 后工具会探索更多输入，失败时尽量缩减样本。保留触发失败的输入并作为回归用例，修复后重新运行。

## 独立练习

执行 go test ./internal/ticket -fuzz=FuzzReserve -fuzztime=10s。把允许最后一张的判断改错后，最小种子会怎样？

## 参考解答

1,1 已经覆盖等于边界，会直接失败。将发现的失败输入纳入普通测试。模糊测试适合纯逻辑和编解码边界，外部服务调用会引入不可重复的状态。

## 官方参考

- [go.dev](https://go.dev/doc/security/fuzz/)
