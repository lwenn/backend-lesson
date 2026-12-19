---
id: race-detector
title: 数据竞争与逻辑竞态
summary: 两个请求都买到最后一张票，race 检测一定会报告吗？
---

## 检测对象是内存访问

> 工作目录：先在独立实验目录复现下面的 Data Race 与 Logical Race 对照实验，随后进入仓库 `examples/booking` 目录运行并发测试。

Go 竞态检测器（`-race`）在底层集成 ThreadSanitizer 运行时检查：**如果两个 goroutine 在没有同步原语约束顺序的情况下并发访问同一块内存，且至少一方是写入，检测器就会报警**。

但“内存访问没有数据竞争”不等于“业务逻辑没有竞态条件”。如果读取库存与扣减库存分别加了各自的细粒度锁，每次内存读写都满足同步要求，`-race` 会毫无波澜地全部通过，而两个买家却可能同时读到最后一张票并全部下单成功。跨进程、跨容器的并发冲突同样不在单进程 `-race` 的视野内。

## 动手验证：Data Race vs Logical Race（TOCTOU）

下面用两段对照测试把两种竞态彻底区分开。在临时目录新建模块（如 `go mod init racedemo`），写入 `race_test.go`：

```go race_test.go · Data Race 与 TOCTOU 逻辑竞态对照
package racedemo

import (
	"sync"
	"testing"
)

// 1. Data Race：两个 goroutine 无锁并发读写同一个 stock 变量
func TestDataRace(t *testing.T) {
	stock := 10
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if stock > 0 {
				stock--
			}
		}()
	}
	wg.Wait()
}

// 2. Logical Race (TOCTOU)：读写各自加了细粒度锁，内存安全但库存会超卖！
type SplitLockStore struct {
	mu    sync.Mutex
	stock int
}

func (s *SplitLockStore) HasStock() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.stock > 0
}

func (s *SplitLockStore) Deduct() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stock--
}

func TestLogicalRacePassesRaceDetector(t *testing.T) {
	store := &SplitLockStore{stock: 1}
	ready := make(chan struct{}, 2)
	start := make(chan struct{})
	var wg sync.WaitGroup

	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ok := store.HasStock() // 锁内读取：两个协程都读到 true
			ready <- struct{}{}
			<-start                // 确定性交错：等双方都通过检查再一起扣减
			if ok {
				store.Deduct()     // 锁内扣减：各自扣 1，最终库存变成 -1
			}
		}()
	}

	<-ready
	<-ready
	close(start)
	wg.Wait()
	t.Logf("final stock = %d", store.stock)
}
```

分别用 `-race` 运行这两个测试：

```sh 终端命令
go test -v -race -run TestDataRace .
go test -v -race -run TestLogicalRacePassesRaceDetector .
```

第一条命令会立即报错并打印类似下面的 `WARNING: DATA RACE` 报告，需要重点阅读三段信息：**当前读写位置与协程号**、**上一次冲突访问位置**、以及**两个 goroutine 分别在哪里被 `go` 创建**：

```text 真实 go test -race 输出摘录
==================
WARNING: DATA RACE
Read at 0x00c000012308 by goroutine 8:
  racedemo.TestDataRace.func1()
      .../race_test.go:15 +0x68       <-- 协程 8 执行 if stock > 0

Previous write at 0x00c000012308 by goroutine 9:
  racedemo.TestDataRace.func1()
      .../race_test.go:16 +0x8c       <-- 协程 9 刚写过 stock--

Goroutine 8 (running) created at:
  racedemo.TestDataRace()
      .../race_test.go:13 +0x70       <-- 协程创建源头
...
--- FAIL: TestDataRace (0.00s)
```

第二条测试 `TestLogicalRacePassesRaceDetector` 则会**通过 `-race` 检测**（PASS），因为每次读写 `s.stock` 都持有 `s.mu`；但它打印出的 `final stock = -1` 暴露了典型的 **TOCTOU（Time-of-Check to Time-of-Use）逻辑竞态**：检查与扣减不在同一个临界区（或事务）内原子完成。

接着进入仓库的 [订单示例](#read/handler-test) `examples/booking` 目录，运行下面两条命令观察完整并发下单测试：

```sh 在 examples/booking 目录执行
go test -race -count=20 ./...
go test -shuffle=on -count=10 ./...
```

`-count=20` 增加调度交错暴露隐患的概率，`-shuffle=on` 随机打乱测试函数执行次序以排查测试间残留的共享状态。

## CGO 依赖与运行开销

开启 `-race` 并非零成本，引入测试流水线前要了解两个工程限制：

- **依赖 CGO**：`-race` 需要 `CGO_ENABLED=1` 与本地 C 工具链（Linux 下需要 `gcc`，macOS 下需要安装 Xcode Command Line Tools）。纯静态 `CGO_ENABLED=0` 环境直接运行 `go test -race` 会报错退出。
- **性能与内存开销**：开启后程序的内存占用通常会增加 **2~10 倍**，CPU 运行时间增加 **2~5 倍**，同时要求系统具备 64 位架构。因此适合在本地与 CI 测试阶段运行，绝不能直接编译 `-race` 二进制去承载线上大流量。

## 独立练习

回顾上面 `TestLogicalRacePassesRaceDetector` 中 `ready` 和 `start` 两个 Channel 的配合方式。如果我们不仅想修复这个逻辑竞态，还要验证并发抢最后 1 张票时“绝不超卖”，断言里只写 `if store.stock < 0 { t.Fatal(...) }` 够不够？

## 参考解答

不够。如果业务代码意外把库存卡在 `0` 却错误地让两个请求都返回“下单成功”（比如扣减前漏判直接 `return nil`），只断言 `stock >= 0` 就会漏过重复出票的严重故障。并发测试必须同时断言**成功下单数 == 1**、**失败数 == 1**，且**初始库存 - 成功订单数 == 最终剩余库存**（库存守恒）。

## 官方参考

- [Go · 竞态检测器（Data Race Detector）](https://go.dev/doc/articles/race_detector)
