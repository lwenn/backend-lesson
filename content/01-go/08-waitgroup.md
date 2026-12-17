---
id: waitgroup
title: Goroutine 起步、WaitGroup 与 Once
summary: 如何启动后台并发任务？为什么主函数一退出任务就被强行终止？又如何保证共享配置只初始化一次？
---

## 为什么 main 返回会强行杀掉所有子协程

在函数调用前加上 `go`，Go 运行时就会创建一个极其轻量的并发执行流——**Goroutine**（初始栈仅 2KB，由 Go 调度器多路复用到少量操作系统线程上）。

但初学者最常踩的第一个坑是：**`go fn()` 只是把任务放进待执行队列并立刻返回，不会等待它执行**。更关键的是，Go 进程与 `main()` 函数绑定——**只要 `main()` 返回，Go 运行时就会直接结束整个进程**，所有还在运行或尚未被调度到的 Goroutine 都会被瞬间强行终止，来不及刷出的日志和半截写操作全部丢失。

要在并发下把协作关系理顺，先掌握标准库 `sync` 包里的两个基石原语：
1. **`sync.WaitGroup`（等一组任务全部结束）**：像一张发车计数牌——启动前在主协程调 `wg.Add(1)` 加计数，任务退出前用 `defer wg.Done()` 减 1，最后主协程用 `wg.Wait()` 阻塞等待计数归零；
2. **`sync.Once`（保证某段初始化只执行一次）**：多个协程同时需要读取同一份懒加载配置时，把加载逻辑放进 `once.Do(fn)`；无论多少个协程并发调用，**只有抢到锁的第一个协程会执行 `fn`**，其余协程会阻塞等待 `fn` 执行完毕后一起放行，保证绝不会读到“初始化了一半”的残缺状态。

```text WaitGroup 与 Once 的协作时序
main 协程: wg.Add(3) ──▶ 启动 G1, G2, G3 ──▶ wg.Wait() (阻塞等待计数归零)
                                              ▲
G1: once.Do(init) ──[唯一执行 init]──▶ 打印配置 ── defer wg.Done()
G2: once.Do(init) ──[等待 G1 完成]───▶ 打印配置 ── defer wg.Done()
G3: once.Do(init) ──[等待 G1 完成]───▶ 打印配置 ── defer wg.Done()
```

## WaitGroup 最容易踩的三大并发错误

使用 `WaitGroup` 时，下面三个错误占了初学者并发 Bug 的九成，其中前两个不会立刻报错，却会在高并发下偶发漏跑或直接卡死整个服务：

| 常见错误写法 | 真实后果 | 正确写法 |
| --- | --- | --- |
| 在 `go func()` 内部调用 `wg.Add(1)` | 竞态条件：主协程可能抢在子协程执行 `Add` 前跑完 `wg.Wait()`，直接提前退出 | 永远在 `go` 语句**之前**的父协程里调用 `wg.Add(1)`（或循环前 `wg.Add(n)`） |
| 把 `wg` 按值传给子函数 `worker(wg)` | 永久死锁：`worker` 减的是副本计数，主协程的 `wg.Wait()` 永远等不到归零 | 必须传指针 `*sync.WaitGroup`（`Once` 同理，首次使用后禁拷贝） |
| 忘记调 `Done()` 或中途 `return` 漏调 | 计数永远不为 0，程序报 `all goroutines are asleep - deadlock!` | 协程体第一行立刻写 `defer wg.Done()`，即使 panic 也能扣减 |

## sync.Once 底层原理与 Go 1.21+ 简化写法

为什么高并发下成千上万个请求都经过 `once.Do(fn)` 却几乎不卡顿？因为 `sync.Once` 底层采用了**原子标志 + 互斥锁的双检查（Double-Checked Locking）**：

```text sync.Once 双检查执行路径
once.Do(fn)
  ├── 快速路径: atomic.LoadUint32(&o.done) == 1 ? ──[是]──▶ 零锁竞争，直接返回!
  └── [否] 慢速路径: o.m.Lock()
        └── 二次检查 o.done == 0 ? ──[是]──▶ defer { atomic.Store(done, 1); Unlock() } ──▶ 执行 fn()
```

1. **快速路径（无锁）**：初始化完成后，后续 99.999% 的调用只做一次原子读就直接返回，无需抢锁；
2. **慢速路径（加锁）**：若 `done == 0`，进入 `o.m.Lock()` 互斥区并二次确认 `o.done == 0`（防止多个同时进慢路径的协程重复初始化）；
3. **写标记顺序**：`defer` 中先置 `done = 1` 再解锁，因此**即使 `fn()` 发生 `panic` 或失败，也绝不会重试**。

从 **Go 1.21** 起，标准库新增了 `sync.OnceFunc`、`sync.OnceValue[T]` 和 `sync.OnceValues[T, E]`，让你不必再在包级别声明 `var once sync.Once` 和外部接收变量，直接把函数包成“带记忆的单次执行器”：

```go Go 1.21+ 简化懒加载
// 单返回值：首次调用执行并缓存结果
var loadConfig = sync.OnceValue(func() string {
    return "prod-v2"
})

// 双返回值（常用于返回配置与 error）：注意若首次返回 err != nil，后续调用也会一直收到该 cached err
var loadCert = sync.OnceValues(func() ([]byte, error) {
    return os.ReadFile("cert.pem")
})
```

## 动手验证

保存为 `main.go`，在独立目录执行 `go run -race main.go`（Go 1.23+，带上 `-race` 顺便检验无竞态）：

```go main.go
package main

import (
	"fmt"
	"sync"
)

func main() {
	var wg sync.WaitGroup
	// 使用 Go 1.21+ sync.OnceValue 替代手动维护 once + 外部全局变量
	getConfig := sync.OnceValue(func() string {
		fmt.Println("init config once")
		return "v2"
	})

	for i := 0; i < 3; i++ {
		wg.Add(1)
		go func(workerID int) {
			defer wg.Done()
			cfg := getConfig()
			fmt.Printf("worker %d sees %s\n", workerID, cfg)
		}(i)
	}
	wg.Wait()
}
```

运行后会看到 `init config once` 只打印一次，而 3 个 worker 都安全读到了 `v2`。若把 `wg.Wait()` 注释掉，程序大概率什么都来不及打印就直接退出；若把 `wg.Add(1)` 移进 `go func` 第一行，高并发下就会偶发漏打输出。

## 独立练习

如果 `once.Do` 里的函数第一次读取远程配置失败并打印了错误（或发生了 panic），后两个任务调用 `once.Do` 时会自动重试一次吗？如果业务要求“启动失败则不能接流量”，或者要求“失败后允许下次调用重试”，分别该如何处理？

## 参考解答

不会自动重试。`sync.Once` 只要调用过一次目标函数（哪怕内部报错返回或 panic），`defer` 都会永久把内部状态标记为“已完成”。对于启动必需的配置，应在接流量之前先同步加载并校验，失败直接返回错误并终止进程；如果需要在运行期支持失败后重试或动态刷新，不能用 `sync.Once`，而应使用 `sync.Mutex` 配合显式状态标记（仅在成功时更新标志）。

## 官方参考

- [Go · sync.WaitGroup 文档](https://pkg.go.dev/sync#WaitGroup)
- [Go · sync.Once 与 OnceValue 文档](https://pkg.go.dev/sync#Once)
