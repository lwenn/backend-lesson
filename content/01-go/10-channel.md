---
id: channel
title: Channel 所有权与背压
summary: 用 Goroutine 之间传消息代替直接共享内存；当入队速度超过出票速度时，缓冲区到底能解决什么？
---

## 无缓冲、有缓冲与背压公式

上一节我们用锁保护共享内存；Go 还推崇另一种并发思路：“通过通信来共享内存”——用 **Channel（通道）** 在 Goroutine 之间传递数据所有权。

先分清两种通道行为：
- **无缓冲通道** `make(chan int)`：发送方和接收方必须同时就绪才能交接（同步握手），谁先到谁阻塞等待。
- **有缓冲通道** `make(chan int, cap)`：内部有容量为 `cap` 的队列，允许生产者短暂跑在消费者前面；一旦队列满了，下一次发送依然会阻塞（或配合 `select ... default` 立即降级）。

理解背压（Backpressure）不需要凭空猜测，直接套一个简单算式：

```text 缓冲队列积压时长推导
假设入队速率 λ = 120 单/秒，出票消费速率 μ = 100 单/秒，队列容量 cap = 200
净积压速率 = λ - μ = 120 - 100 = 20 单/秒
队列撑满时间 = cap / (λ - μ) = 200 / 20 = 10 秒

结论：扩大缓冲区只能把“队列满”推迟几秒，不能提高消费吞吐。
队列满后必须三选一：阻塞等待、明确返回繁忙拒绝、或落盘持久化排队。
```

关于关闭通道的**所有权铁律**：**永远由发送方关闭通道（绝不由接收方关闭）**，向已关闭的通道发送数据会直接引发 panic。当存在多个生产者时，需要一个协调者通过 `WaitGroup` 等所有生产者退出后再统一 `close(ch)`。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。下面的程序启动了一个真实的后台消费者 Goroutine，并在主协程演示“正常入队 + 队列满时用 `select/default` 非阻塞感知 + 关闭后排空剩余消息”：

```go main.go
package main

import (
	"fmt"
	"sync"
	"time"
)

func main() {
	q := make(chan int, 2)
	var wg sync.WaitGroup

	// 启动消费者（模拟每单处理耗时 40ms）
	wg.Add(1)
	go func() {
		defer wg.Done()
		for orderID := range q { // 通道关闭且排空后自动结束循环
			time.Sleep(40 * time.Millisecond)
			fmt.Println("issued order:", orderID)
		}
		// 显式读取已关闭的空通道：返回零值和 ok=false，用于区分真实发送的 0
		v, ok := <-q
		fmt.Printf("after close: val=%d ok=%v\n", v, ok)
	}()

	// 生产者快速投递 4 笔订单，容量为 2 时第 3 或第 4 笔会触发繁忙拒绝
	for id := 41; id <= 44; id++ {
		select {
		case q <- id:
			fmt.Println("queued order:", id)
		default:
			fmt.Println("queue full, reject:", id)
		}
	}

	close(q) // 发送方确认不再发送后关闭
	wg.Wait()
}
```

运行后会观察到前几笔迅速入队、溢出请求走 `default` 打印 `queue full, reject`，而已经入队的订单在 `close(q)` 之后仍被消费者全部安全处理完毕。

## 独立练习

1. 调用 `close(q)` 后，已经放进缓冲区的 `41`、`42` 会被丢弃吗？
2. 如果每秒涌入 150 单、消费上限 100 单，把队列容量设为 500 能维持多久不触发溢出？如果接口已经向买家承诺“下单受理成功”，可以在 `default` 分支静默丢弃请求吗？

## 参考解答

1. 不会丢弃。关闭只表示“以后不再有新数据写入”，消费者通过 `for range` 或 `<-q` 依然会把缓冲区里已有的数据按序取完，取空后才会读到 `0, false`。
2. 净积压速率 `150 - 100 = 50 单/秒`，`500 / 50 = 10 秒` 后队列就会打满。如果已经向用户承诺受理，绝对不能静默丢弃——要么在入口直接拒绝并返回繁忙状态码，要么先写入数据库/持久化消息队列再应答。

## 官方参考

- [Go · Effective Go：Channels 并发模式](https://go.dev/doc/effective_go#channels)
- [Go · 语言规范：Channel 类型](https://go.dev/ref/spec#Channel_types)
