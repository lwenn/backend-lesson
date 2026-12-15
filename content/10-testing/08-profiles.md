---
id: profiles
title: CPU、堆与阻塞画像
summary: CPU 不高但 P99 翻倍，为什么 CPU 火焰图没找到原因？
---

## 采样口径不同

CPU profile 统计正在消耗处理器的栈。阻塞画像记录等待同步原语的地点，互斥画像归因于导致争用的持锁路径。堆画像区分累计分配和仍存活对象。

## 动手验证

```sh
go test ./internal/ticket -bench Reserve -cpuprofile cpu.out -memprofile mem.out
go tool pprof -top cpu.out
go tool pprof -top -sample_index=alloc_space mem.out
```

## 独立练习

如果 Trace 显示 180ms 在等待连接池，但 SQL 只用 5ms，下一步应收集什么？

## 参考解答

先看池大小、借用时长和未关闭的游标，再排查长事务。CPU 采样无法直接量化休眠时间。不同画像会带来额外开销，隔离环境一次改变一项。

## 官方参考

- [go.dev](https://go.dev/blog/pprof)
