---
id: limits
title: 令牌桶与并发上限
summary: 允许每秒 100 次下单，为什么服务内仍堆着上千个请求？
---

## 速率只控制进入速度

令牌桶按速率补充，桶容量决定瞬时突发量。并发信号量限制正在占用资源的工作数。若每个请求平均卡 12 秒，稳定条件下 100 次每秒对应约 1200 在途。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"fmt"
)

func main() {
	slots := make(chan struct{}, 2)
	for i := 0; i < 3; i++ {
		select {
		case slots <- struct{}{}:
			fmt.Println("start", i)
		default:
			fmt.Println("busy", i)
		}
	}
}
```

## 独立练习

按当前代码推演三个任务，如何在实际运行时归还名额？四个副本各限 100 是否能保证全站 100？

## 参考解答

前两个进入，第三个拒绝。取得名额后在任务函数中 defer 归还，失败和取消也必须执行。各副本独立计数可能达到 400，严格全局预算需集中协调或预分配。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/golang.org/x/time/rate)
