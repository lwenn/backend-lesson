---
id: benchmark
title: 基准测试与分配开销
summary: 同一个库存方法两次耗时差了 5%，是否值得改写？
---

## 先稳定输入与环境

避免把一次性构造、网络和日志算入纯函数成本。每轮重新设置状态，否则后续全是售罄分支。分别报告 ns/op、B/op、allocs/op 和多轮分布。

Go 会调整 b.N，让一轮测量持续足够长的时间，再用总时间除以迭代次数得到 ns/op。若一直使用同一个库存对象，第一次执行后它就售罄，后面测量的都是快速失败。每个用例要明确自己测成功路径、拒绝路径还是完整的混合负载。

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

把代码放进含 testing 导入的 _test.go 文件。每轮都构造一张余票并核对最终库存，测得的耗时也会包含这次构造和断言。若结果非常小且为零分配，查看编译器内联信息，并更换有代表性的输入。比较不同实现时保持 Go 版本、机器、并行度和数据分布一致。

## 独立练习

运行 go test ./internal/ticket -run '^$' -bench Reserve -count=10。为什么这个结果不能直接换算成 HTTP 下单吞吐？

## 参考解答

小函数可能被内联甚至部分常量折叠。引入多样输入、保留可观察结果，用 benchstat 比较同机器多轮样本。真实系统还包含网络、排队、事务和锁等待。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/testing#hdr-Benchmarks)
