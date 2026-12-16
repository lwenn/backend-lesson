---
id: profiles
title: CPU、堆与阻塞画像
summary: CPU 不高但 P99 翻倍，为什么 CPU 火焰图没找到原因？
---

## 采样口径不同

CPU profile 统计正在消耗处理器的栈。阻塞画像记录等待同步原语的地点，互斥画像归因于导致争用的持锁路径。堆画像区分累计分配和仍存活对象。

假设接口总耗时 200ms，其中 180ms 在等数据库连接。这段等待很少占 CPU，CPU 画像里最大的函数可能只是剩下 20ms 中的 JSON 序列化。即使把序列化成本降到零，也无法回收连接等待的时间。先用请求追踪把计算和等待分开，再选择采样方式。

## 动手验证

```sh
go test ./internal/ticket -bench Reserve -cpuprofile cpu.out -memprofile mem.out
go tool pprof -top cpu.out
go tool pprof -top -sample_index=alloc_space mem.out
```

先完成上一节的 BenchmarkReserve。top 输出中的 flat 是函数自身承担的样本，cum 还包括它调用的子函数。alloc_space 看累计分配量，换成 inuse_space 观察仍存活的样本。小函数可能几乎不分配，画像很稀疏时可改用包含真实编码工作的基准。

## 独立练习

如果 Trace 显示 180ms 在等待连接池，但 SQL 只用 5ms，下一步应收集什么？

## 参考解答

先看池大小、借用时长和未关闭的游标，再排查长事务。CPU 采样无法直接量化休眠时间。不同画像会带来额外开销，隔离环境一次改变一项。

## 官方参考

- [go.dev](https://go.dev/blog/pprof)
