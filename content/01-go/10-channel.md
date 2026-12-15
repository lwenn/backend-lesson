---
id: channel
title: Channel 所有权与背压
summary: 出票速度只有入队速度的一半，缓冲区到底能解决什么？
---

## 发送也是流量控制

无缓冲通道让交接双方会合，有缓冲通道允许生产者短暂超前。满队列会阻塞下一次发送。只有明确知道不会再发送的一方才能关闭，多生产者应由协调者等待所有生产者退出。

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

## 独立练习

打印 full 后，关闭队列会不会丢掉前两单？如果每秒多进 50 单，容量 500 能维持多久？

## 参考解答

先读到 41、42，再得到 0 false。空队列约 10 秒填满。选择限时等待、明确拒绝或持久化排队；若订单已承诺受理，不能在 default 分支静默丢弃。

## 官方参考

- [go.dev](https://go.dev/ref/spec#Channel_types)
