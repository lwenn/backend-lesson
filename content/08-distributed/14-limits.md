---
id: limits
title: 令牌桶与并发上限
summary: 对比四种经典限流算法，区分速率上限与并发上限，用 Go x/time/rate 与 defer 归还信号量守住服务容量。
---

## 四种限流算法对比

保护服务不被突发流量打垮时，首先要搞清**进入速率（QPS）**与**在途并发（Concurrency）**的差别，并选择合适的限流算法：

| 限流算法 | 核心原理 | 能否应对短时突发 | 工程缺点与适用场景 |
| --- | --- | --- | --- |
| 固定窗口计数器 | 按整秒/整分切分桶计数 | 无法平滑突发 | 存在「临界突刺」问题（如第 0.9s 与第 1.1s 各放行上限，200ms 内翻倍） |
| 滑动日志/窗口 | 按滚动时间片统计最近 `1s` 请求 | 较平滑 | 需记录明细时间戳或细粒度子桶，高 QPS 下内存占用稍高 |
| 漏桶（Leaky Bucket） | 请求先入缓冲队列，以恒定速率流出 | 强制整形，几乎不允许突发 | 下游响应固定平滑，但突发合法流量会被排队拖慢 |
| **令牌桶（Token Bucket）** | 按恒定速率往容量 `b` 的桶里放令牌，请求取走令牌放行 | **允许不超过 `b` 的短时合法突发** | Go 标准扩展库 `golang.org/x/time/rate` 原生实现，单机 API 首选 |

## 速率控制不住慢请求：并发信号量同样必需

限流器只管「每秒放进来几个新请求」，不管「进来的请求多久能出去」。假如你的令牌桶限流设为 `100 QPS`，平时单次请求耗时 `20ms`，稳定状态下在途并发只有 `100 × 0.02 = 2` 个，非常轻松；一旦下游数据库变慢，单次耗时涨到 `12 秒`，哪怕入口依然严格守在 `100 QPS`，12 秒后服务内部也会堆积 **`100 × 12 = 1,200` 个正在占着 Goroutine 和连接不放的在途请求**，瞬间引发 OOM！

因此，保护自身必须把「**令牌桶（控速率）**」和「**并发信号量（控最大在途数）**」叠在一起使用。

## 动手验证：x/time/rate + defer 归还信号量

下面的程序组合了 `golang.org/x/time/rate` 令牌桶与带缓冲 channel 并发信号量。注意获取信号量后务必在执行函数内部通过 `defer` 归还，保证无论成功、报错还是 panic 都绝不会泄露名额。保存为 `main.go`，执行 `go run main.go`（需要先在模块中 `go get golang.org/x/time/rate`）：

```go main.go
package main

import (
	"fmt"
	"sync"
	"time"

	"golang.org/x/time/rate"
)

type Gate struct {
	limiter *rate.Limiter
	slots   chan struct{}
}

func NewGate(qps float64, burst, maxConcurrency int) *Gate {
	return &Gate{
		limiter: rate.NewLimiter(rate.Limit(qps), burst),
		slots:   make(chan struct{}, maxConcurrency),
	}
}

func (g *Gate) Run(fn func()) bool {
	if !g.limiter.Allow() {
		return false // 超过速率预算：触发 429 限流
	}
	select {
	case g.slots <- struct{}{}:
		defer func() { <-g.slots }() // 任何退出路径都确保归还并发槽位
		fn()
		return true
	default:
		return false // 在途并发打满：防止慢依赖拖垮全机
	}
}

func main() {
	gate := NewGate(100, 5, 2) // 每秒 100 次、突发 5，但最多允许 2 个同时在途
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			ok := gate.Run(func() {
				time.Sleep(50 * time.Millisecond)
			})
			fmt.Printf("req=%d accepted=%v\n", id, ok)
		}(i)
	}
	wg.Wait()
}
```

## 独立练习

1. 上面代码启动 4 个并发协程抢占 `burst=5, maxConcurrency=2` 的入口闸门，实际会有几个被放行、几个被拒绝？
2. 如果把这套限流参数直接原封不动部署到 4 个 Kubernetes Pod 副本上，全站总速率能保证不超过 `100 QPS` 吗？

## 参考解答

1. 由于 4 个协程同时抢占速率充足（突发 5）但只有 2 个并发槽位的 `slots`，最终只有 2 个能进入执行，另外 2 个会在 `default` 分支立即返回 `false` 触发快速拒绝。
2. 不能。单机限流互不感知，4 个副本各限 100 会让全站总吞吐最高达到 `400 QPS`。要控制全站全局预算，要么按副本数把单机配额切分成 `总预算 / 副本数`（如每台 `25 QPS`），要么在网关层借助 Redis + Lua 滑动窗口/令牌桶做集中限流。

## 官方参考

- [Go 扩展库 · golang.org/x/time/rate 令牌桶文档](https://pkg.go.dev/golang.org/x/time/rate)
