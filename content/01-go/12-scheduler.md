---
id: scheduler
title: GMP 调度与计算并行度
summary: 启动一千个 Goroutine 计算票价，为什么吞吐没有增长一千倍？从用户态调度模型看懂 CPU 密集与 I/O 密集的本质差异。
---

## 先对比线程与协程，再看懂 GMP

操作系统线程（OS Thread）由内核调度，默认栈通常 1~8MB，创建和上下文切换都要进内核态；而 Go 的 **Goroutine** 初始栈只有 **2KB**（按需动态伸缩），由 Go 运行时在用户态调度，单机轻松启动数万个。

Go 调度器由三个核心角色组成——**G / M / P**：

```text Go GMP 调度架构示意图
        [全局运行队列 GRQ]
               │ (本地队列空或定期均衡时拉取)
               ▼
  P0 (逻辑处理器，数量=GOMAXPROCS)        P1 (空闲可从 P0 窃取一半 G)
   ├── 本地队列 LRQ: [G2] [G3]             ├── 本地队列 LRQ: [ ]
   └── 绑定 M0 (OS 线程) ──▶ 正在运行 G1     └── 绑定 M1 (OS 线程)
                                 │
                   ┌─────────────┴─────────────┐
             发起网络/DB I/O               阻塞系统调用 (如文件/CGO)
                   ▼                           ▼
         G1 挂起进 Netpoller             M0 带着 G1 阻塞，
         M0 立刻切去跑 G2！              P0 转交给备用 M2 继续跑 G2！
```

这里最关键的结论是：**`P` 的数量（默认等于 CPU 核数，由 `GOMAXPROCS` 控制）才决定同一瞬间最多能并行执行多少段 Go 计算代码**。
- 如果是 **I/O 密集型**（例如等数据库返回 50ms，纯计算 2ms）：哪怕只有 1 个 `P`，第一个请求在等网络时，调度器立刻把同一个 `M` 切去处理第二个请求，两段等待重叠，并发数大增。
- 如果是 **CPU 密集型**（每个请求纯算 50ms）：1 个 `P` 同一时间只能算 1 个请求，开 1000 个 Goroutine 只会让它们在 `LRQ` 里互相排队等 CPU，每个人的延迟反而拉长。

## 动手验证

保存为 `main.go`，在独立目录用 `go build -o sched main.go` 编译后，分别用 `GOMAXPROCS=1` 和 `GOMAXPROCS=2`（配合 `GODEBUG=schedtrace=500` 每 500ms 打印一次调度器快照）观察耗时和队列变化：

```go main.go
package main

import (
	"fmt"
	"runtime"
	"sync"
	"time"
)

func burnCPU(n int) int {
	sum := 0
	for i := 0; i < n; i++ {
		sum += i % 7
	}
	return sum
}

func main() {
	start := time.Now()
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_ = burnCPU(200_000_000)
		}()
	}
	wg.Wait()
	fmt.Printf("GOMAXPROCS=%d elapsed=%v\n", runtime.GOMAXPROCS(0), time.Since(start))
}
```

```sh 运行与观测调度摘要
go build -o sched main.go
GOMAXPROCS=1 GODEBUG=schedtrace=500 ./sched
GOMAXPROCS=2 GODEBUG=schedtrace=500 ./sched
```

`schedtrace` 会输出类似 `SCHED 502ms: gomaxprocs=1 idleprocs=0 threads=4 spinningthreads=0 needspinning=0 idlethreads=2 runqueue=0 [7]` 的记录：其中 `gomaxprocs` 是 `P` 总数，`idleprocs=0` 表示所有 `P` 都在满负荷干活，`runqueue=0 [7]` 表示全局队列 0 个、局部队列还有 7 个 `G` 在排队等待计算。对比两次 `elapsed`，就能直观看到增加并行核心数（而不只是增加 Goroutine）如何缩短纯计算总耗时。

## 独立练习

如果容器分配的 CPU 配额相当于 2 核，每笔下单的纯 CPU 计算耗时 4ms（忽略 I/O 开销），理论上每秒最多能处理多少单？如果监控看到可运行队列（`runqueue`）持续积压，该如何进一步排查瓶颈？

## 参考解答

理论上限约 `2 核 × (1000ms / 4ms) = 500 单/秒`。排查时应结合 CPU profile（看热点计算函数）、容器 cgroup CPU 节流指标（确认是否被宿主机限流）以及 `schedtrace` 的可运行队列长度；如果 `idleprocs` 长期不为空却响应慢，则问题不在 CPU 排队，而应转向排查 I/O 等待或互斥锁竞争。

## 官方参考

- [Go · runtime 包文档与 GODEBUG 说明](https://pkg.go.dev/runtime)
- [Go · 诊断工具与调度延迟分析](https://go.dev/doc/diagnostics)
