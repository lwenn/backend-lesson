---
id: benchmark
title: 基准测试与分配开销
summary: 同一个库存方法两次耗时差了 5%，是否值得改写？
---

## 先稳定输入与环境

避免把一次性构造、网络和日志算入纯函数成本。每轮重新设置状态，否则后续全是售罄分支。分别报告 ns/op、B/op、allocs/op 和多轮分布。

## 动手验证

```go
// 放到 ticket 包的测试文件
func BenchmarkReserve(b *testing.B) {
    b.ReportAllocs()
    for i:=0;i<b.N;i++ {
        e:=Event{Stock:1}
        if err:=e.Reserve(1); err!=nil || e.Stock!=0 { b.Fatal(err) }
    }
}
```

## 独立练习

运行 go test ./internal/ticket -run '^$' -bench Reserve -count=10。为什么这个结果不能直接换算成 HTTP 下单吞吐？

## 参考解答

小函数可能被内联甚至部分常量折叠。引入多样输入、保留可观察结果，用 benchstat 比较同机器多轮样本。真实系统还包含网络、排队、事务和锁等待。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/testing#hdr-Benchmarks)
