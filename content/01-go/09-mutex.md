---
id: mutex
title: 互斥锁与库存不变量
summary: 为什么不加锁会触发数据竞争、只给扣减加锁依然会超卖？亲手用 -race 复现并守住临界区。
---

## 临界区要覆盖完整决策

多个 Goroutine 同时读写同一块内存（如余票变量 `stock`）时，就会产生**数据竞争（Data Race）**——两个 CPU 核心可能同时读到旧值 `1`，各自减 1 后写回 `0`，结果 1 张票卖出了 2 份。

更隐蔽的错误是“**只锁一半**”（Check-Then-Act 拆分）：甲加锁读到 `stock == 1` 后立即解锁，乙也加锁读到 `stock == 1`；随后两人再各自加锁扣减，依然超卖！互斥锁 `sync.Mutex` 的职责，是把**读取判断、修改写入**这一整段维护业务不变量（如 `stock + sold == 总库存`）的**临界区**原子地包在一起：

```text 错误的两段锁 vs 正确的整段临界区
[错误] 甲: Lock->读1->Unlock             Lock->扣减->Unlock
       乙:         Lock->读1->Unlock         Lock->扣减->Unlock  (卖了两次!)

[正确] 甲: Lock ──▶ 读1 ──▶ 扣为0 ──▶ sold+1 ──▶ Unlock
       乙:          [等待锁...]                  Lock ──▶ 读0 ──▶ 不扣 ──▶ Unlock
```

## 饥饿模式与不可重入死锁

理解 `sync.Mutex` 的两个底层特性，能帮你避开线上最难排查的卡死故障：
1. **正常模式 vs 饥饿模式**：正常模式下，新来的 Goroutine 会在 CPU 上自旋尝试抢锁（省去挂起/唤醒调度开销），但可能让等待队列里的老 Goroutine 长期抢不到锁；一旦队列头协程等待超过 **1ms**，锁会切换为**饥饿模式**——新协程不再自旋抢锁而是直接排到队尾，锁释放时直接交给队头协程，直到队列清空或等待低于 1ms 才恢复正常模式，兼顾吞吐与公平性。
2. **严格不可重入（Non-reentrant）**：与 Java 的 `synchronized` 不同，Go 的 `sync.Mutex` **不记录持有者的协程 ID**。如果协程 A 已经持锁进入 `Buy()`，内部又调用了同样去调 `mu.Lock()` 的 `GetStock()`，协程 A 就会**卡在等待自己释放锁上，导致永久死锁**！工程上的标准解法是把纯逻辑拆成无锁私有函数（后缀习惯加 `Locked`），只由外层公开方法负责加锁解锁：

```go 不可重入死锁的正确规避写法（Locked 后缀约定）
func (s *Inventory) stockLocked() int { return s.stock } // 约定：调用前调用方必须已持有 s.mu

func (s *Inventory) GetStock() int {
    s.mu.Lock()
    defer s.mu.Unlock()
    return s.stockLocked()
}
```

## 读写锁、原子操作与锁粒度计算

不是所有并发共享都需要同一把大锁，先分清三种同步手段的选型边界：

| 工具 | 并发规则 | 适用场景 | 选型陷阱 |
| --- | --- | --- | --- |
| `sync.Mutex` | 任意时刻仅 1 个协程进入 | 多字段关联修改（如 `stock--` 同时 `sold++`）、读写混杂 | 持锁期间做数据库或 HTTP IO 会拖垮全局吞吐 |
| `sync.RWMutex` | 读-读共享；读-写、写-写互斥（新写锁阻塞后续新读锁防写饥饿） | **读占比极高（>90%）且读操作耗时较长**的内存缓存字典 | 临界区仅几纳秒或写多时，维护读者计数开销反而比 `Mutex` 更慢 |
| `sync/atomic` | CPU 硬件级单条指令原子完成 | 单一计数器、开关标志（`atomic.Int64`、`atomic.Bool`） | 无法同时保证两个独立变量的一致性不变量 |

锁的粒度直接决定服务吞吐上限。按串行时间算一笔账：如果误把 2ms 的网络/写库操作放进锁里，即使 CPU 有 16 核，这把锁最高也只能支撑 `1000ms / 2ms = 500 QPS`；如果锁内只做纯内存扣减（约 100 纳秒 = 0.0001ms），理论上限就能跳到千万级。当单把锁依然成为热点瓶颈时，还可以采用**分片锁（Sharded Mutex）**——例如按 `eventID % 16` 拆成 16 把独立锁，不同场次的抢票互不阻塞，竞争立刻降为原来的 1/16。

## 动手验证

保存为 `main.go`，在独立目录运行。建议**先故意注释掉 `mu.Lock()` 和 `defer mu.Unlock()`**，执行 `go run -race main.go`，亲眼观察 Go 竞态检测器报告的 `WARNING: DATA RACE` 和 `sold > 10` 的超卖结果；然后恢复加锁再跑一次对照：

```go main.go
package main

import (
	"fmt"
	"sync"
	"sync/atomic"
)

func main() {
	var mu sync.Mutex
	stock, sold := 10, 0
	var attempts atomic.Int64 // 单纯统计总尝试次数，用原子操作即可，无需争抢同一把业务锁
	var wg sync.WaitGroup

	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			attempts.Add(1)
			mu.Lock()
			defer mu.Unlock()
			if stock > 0 {
				stock--
				sold++
			}
		}()
	}

	wg.Wait()
	fmt.Printf("attempts=%d stock=%d sold=%d\n", attempts.Load(), stock, sold)
}
```

恢复 `mu.Lock()`/`mu.Unlock()` 后再次执行 `go run -race main.go`，结果稳定为 `attempts=100 stock=0 sold=10` 且无任何竞态警告。`-race` 会在编译时插桩记录每次内存读写，运行期会带来数倍性能开销，适合在单元测试和压测排查时开启，不要直接开着 `-race` 部署上线。

## 独立练习

1. 单机上 `go run -race main.go` 已经完全通过了。如果我们把这套带 `sync.Mutex` 的代码部署成 2 个独立进程（各初始化 10 张票），`-race` 还能检测出超卖吗？跨实例怎么守住库存？
2. 某结构体同时提供 `GetStock()` 和 `Buy()` 两个方法，两者各自内部都有 `mu.Lock()`。如果 `Buy()` 在持锁后直接调用 `this.GetStock()`，运行时会发生什么？

## 参考解答

1. 不能。`sync.Mutex` 和 `-race` 只管得了**同一个进程内的共享内存**。两个进程各有自己的 `stock=10`，加起来会卖出 20 张且没有任何内存竞争报错。跨进程/多实例部署时，必须把条件扣减放进共同的权威数据源（如 [PostgreSQL 事务](#read/2.3)），用数据库原子语句兜底。
2. 会立刻**永久阻塞死锁**（单协程自死锁），因为 `sync.Mutex` 不可重入。正确做法是提取无锁私有方法 `stockLocked() int`，由 `GetStock()` 和 `Buy()` 各自在持锁后调用 `stockLocked()`。

## 官方参考

- [Go · sync.Mutex 与 RWMutex 文档](https://pkg.go.dev/sync#Mutex)
- [Go · sync/atomic 原子操作文档](https://pkg.go.dev/sync/atomic)
- [Go · 数据竞态检测器指南](https://go.dev/doc/articles/race_detector)
