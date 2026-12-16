---
id: waitgroup
title: 任务收尾与只执行一次
summary: 多个出票任务共享一份配置，怎样保证只初始化一次并在全部结束后汇总？
---

## 两个不同的同步条件

WaitGroup 的计数归零表示本轮任务结束。启动任务之前先 Add，进入任务立即安排 Done。Once 保证同一个实例上的初始化函数最多执行一次，返回后其他调用方才能安全读取结果。

假设三个后台任务都需要同一份配置。每个任务启动时调用同一个 Once 的 Do，只有一个执行初始化，其他调用等它完成后再返回。WaitGroup 管理的是这三个任务本身，主函数若不等待就可能提前退出。两个同步对象都要由参与者共享，首次使用后不要复制。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"fmt"
	"sync"
)

func main() {
	var wg sync.WaitGroup
	var once sync.Once
	var config string
	for i := 0; i < 3; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); once.Do(func() { config = "v2"; fmt.Println("init") }); fmt.Println(config) }()
	}
	wg.Wait()
}
```

记录 init 和 v2 各出现几次。若配置读取函数返回错误，但 Do 的函数已经返回，下一次 Do 不会自动重试。启动时必须成功的配置可先加载、校验再启动任务。运行中需要刷新配置时，则要另外管理版本、重试和读写同步。

## 独立练习

初始化第一次读取配置失败，后两个任务会自动再试吗？如果业务需要恢复该如何处理？

## 参考解答

原例只打印一次 init，三个调用都看到 v2。Once 不根据业务错误重试，panic 后也视为已执行。启动必需的配置应在接流量前加载并验证，动态刷新使用独立更新流程和不可变快照。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/sync#Once)
