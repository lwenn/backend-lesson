---
id: scheduler
title: GMP 调度与计算并行度
summary: 启动一千个 goroutine 计算票价，吞吐为什么没有增长一千倍？
---

## 区分可运行和正在运行

G 表示 goroutine，M 是操作系统线程，P 持有运行 Go 代码所需的调度资源。P 的数量决定可同时执行 Go 代码的并行度。局部队列减少全局竞争，空闲 P 可以窃取任务。

阻塞系统调用可能让运行时把 P 转交给另一线程。网络等待通常交给轮询器。大量可运行任务仍会消耗栈空间和调度时间。

## 动手验证

```sh
GOMAXPROCS=1 GODEBUG=schedtrace=1000 go run ./cmd/api
# 在另一终端重复访问 /healthz，观察运行队列与空闲 P
```

## 独立练习

CPU 配额相当于两核，每单纯计算 4ms。忽略其他开销，理论上每秒最多处理多少单？队列持续增长时如何验证瓶颈？

## 参考解答

约 500 单。比较 CPU 采样、容器节流时间和可运行队列。若 CPU 空闲而响应慢，改查 I/O 或锁等待。单独增加 goroutine 数量不会提高计算上限。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/runtime)
