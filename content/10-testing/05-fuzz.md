---
id: fuzz
title: 模糊测试与业务不变量
summary: 如何让测试自动寻找意外的请求数量组合？
---

## 从性质推导断言

对库存大于等于零的 Event，成功预订后库存差应等于请求数量，失败不改变库存。Go fuzz 从种子变异输入，发现失败时会缩小样本并保存成回归用例。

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

## 独立练习

执行 go test ./internal/ticket -fuzz=FuzzReserve -fuzztime=10s。把允许最后一张的判断改错后，最小种子会怎样？

## 参考解答

1,1 已经覆盖等于边界，会直接失败。将发现的失败输入纳入普通测试。模糊测试适合纯逻辑和编解码边界，外部服务调用会引入不可重复的状态。

## 官方参考

- [go.dev](https://go.dev/doc/security/fuzz/)
