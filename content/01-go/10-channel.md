---
id: channel
title: Channel 所有权与背压
summary: 入队速度超过出票速度，缓冲区到底能解决什么？
---

## 发送也是流量控制

无缓冲通道让交接双方会合，有缓冲通道允许生产者短暂超前。满队列会阻塞下一次发送。只有明确知道不会再发送的一方才能关闭，多生产者应由协调者等待所有生产者退出。

设入队速率每秒 120 个任务，处理速率每秒 100 个，空队列容量 200。在速率不变的情况下，约 10 秒后队列就满了。此后发送方必须等待、拒绝新任务或把工作保存到可靠存储。扩容只能延后满队列出现的时间，不能提高消费速率。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"fmt"
)

func main() {
	q := make(chan int, 2)
	q <- 41
	q <- 42
	select {
	case q <- 43:
		fmt.Println("accepted")
	default:
		fmt.Println("full")
	}
	close(q)
	for v := range q {
		fmt.Println(v)
	}
	v, ok := <-q
	fmt.Println(v, ok)
}
```

先写入 41、42 后已经没有空位。此时没有接收者，尝试发送 43 的 select 会走 default。关闭通道仍允许取出已有的两个值。取完后再读得到整数零值和 false，后者用来区别真正发送了数字 0。多个生产者应由协调者等所有发送结束再关闭。

## 独立练习

打印 full 后，关闭队列会不会丢掉前两单？如果每秒多进 50 单，容量 500 能维持多久？

## 参考解答

先读到 41、42，再得到 0 false。空队列约 10 秒填满。选择限时等待、明确拒绝或持久化排队；若订单已承诺受理，不能在 default 分支静默丢弃。

## 官方参考

- [go.dev](https://go.dev/ref/spec#Channel_types)
