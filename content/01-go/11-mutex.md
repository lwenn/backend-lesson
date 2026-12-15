---
id: mutex
title: 互斥锁与库存不变量
summary: 只给扣减操作加锁，两个请求为什么仍能买到同一张票？
---

## 临界区要覆盖决策

读取余量、判断能否卖出、更新余量共同维护库存非负。把它们拆成两个锁区间，两个调用仍可能同时通过检查。锁保护的是同一进程内共享同一个锁实例的访问。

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

## 独立练习

运行 go run -race main.go。若部署两个各有 10 张票的进程，检测器会报告超卖吗？

## 参考解答

单进程结果 0 10。两个进程的内存独立，即使合计卖出 20 张也不会触发数据竞争报告。跨实例要把条件更新放进共同的权威数据源。锁内避免远程调用，防止慢请求阻塞全部买家。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/sync#Mutex)
