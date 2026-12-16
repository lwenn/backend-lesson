---
id: mutex
title: 互斥锁与库存不变量
summary: 只给扣减操作加锁，两个请求为什么仍能买到同一张票？
---

## 临界区要覆盖决策

读取余量、判断能否卖出、更新余量共同维护库存非负。把它们拆成两个锁区间，两个调用仍可能同时通过检查。锁保护的是同一进程内共享同一个锁实例的访问。

假设只剩 1 张票。甲拿锁读取 1 后立即解锁，乙也读取 1。若两人只在写回时重新加锁，就可能先后写入 0，并分别生成成功订单。每次访问都有锁，最终库存也非负，但一张票卖了两次。要把影响决策的读取和对应写入放在同一次持锁范围内。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"fmt"
	"sync"
)

func main() {
	var mu sync.Mutex
	stock, sold := 10, 0
	var wg sync.WaitGroup
	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			mu.Lock()
			defer mu.Unlock()
			if stock > 0 {
				stock--
				sold++
			}
		}()
	}
	wg.Wait()
	fmt.Println(stock, sold)
}
```

100 个协程结束后再读取两个计数器，预期余票 0、成功 10。先等待所有更新完成才能做最终对账。若把远程出票也放在锁内，一次慢请求就会让后续买家全部等待。临界区应尽量只包含保护这个约束所需的操作。

## 独立练习

运行 go run -race main.go。若部署两个各有 10 张票的进程，检测器会报告超卖吗？

## 参考解答

单进程结果 0 10。两个进程的内存独立，即使合计卖出 20 张也不会触发数据竞争报告。跨实例要把条件更新放进共同的权威数据源。锁内避免远程调用，防止慢请求阻塞全部买家。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/sync#Mutex)
