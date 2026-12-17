---
id: defer
title: defer、panic 与资源回收
summary: 批量导出订单时，每个循环都写了 defer Close，为什么仍可能耗尽文件描述符？以及 panic/recover 的作用边界在哪里？
---

## 返回边界决定释放时刻

`defer` 用来在函数退出前释放文件、锁或网络连接等资源。先记住它的三条执行规律：
1. **后进先出（LIFO）**：同一函数里后登记的 `defer` 先执行；
2. **参数立即求值，闭包延迟读取**：`defer fn(x)` 登记那一刻就固定了 `x` 的值，而 `defer func(){ ... x ... }()` 会在函数返回时读取 `x` 的最新值；
3. **随函数返回触发，而不是随 `for` 代码块触发**。

因此，如果在一个循环里打开 1000 个分片文件并每次直接写 `defer f.Close()`，前 999 个文件在循环结束、整个外层函数返回前**一个都不会关闭**，极易耗尽操作系统的文件描述符（`too many open files`）。正确做法是把“打开 → 读取 → `defer Close`”抽成一个独立小函数，每次迭代返回时立即释放。同时，只有打开成功（`err == nil`）才登记 `defer Close()`，避免对空指针调用关闭。

对于不可恢复的严重错误（`panic`），运行时会顺着**当前 Goroutine** 的调用栈向上逐层触发已登记的 `defer`。如果在延迟函数里**直接**调用 `recover()`，就能接住本次 `panic`；但它无法跨 Goroutine 捕获其他后台任务里抛出的 `panic`。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。下面的程序依次验证三件事：求值时机、用子函数作用域及时关闭资源、`recover` 捕获当前协程的 `panic`：

```go main.go
package main

import (
	"fmt"
	"os"
)

func evalTiming() {
	n := 1
	defer fmt.Println("arg:", n)                  // 登记时 n=1，最终输出 1
	defer func() { fmt.Println("closure:", n) }() // 返回时读取 n=2，先于上一行执行
	n = 2
}

// processOne 将打开和关闭隔离到单次函数调用的生命周期内
func processOne(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close() // 本函数返回即刻关闭，不会拖到外层循环结束
	return nil
}

func safeCall(fn func()) (recovered any) {
	defer func() {
		if r := recover(); r != nil {
			recovered = r
		}
	}()
	fn()
	return nil
}

func main() {
	evalTiming()
	_ = processOne("non-existent.txt")
	err := safeCall(func() { panic("unexpected nil config") })
	fmt.Println("recovered:", err)
}
```

运行时先看到 `closure: 2`，再看到 `arg: 1`，最后输出 `recovered: unexpected nil config`。注意：日常业务错误一律用 `error` 返回，不要把 `panic`/`recover` 当成常规控制流。

## 独立练习

1. 如果导出函数先创建了底层文件 `f`，再用压缩写入器 `gw := gzip.NewWriter(f)` 包裹它，两个 `Close` 应该按什么顺序登记 `defer`？为什么？
2. 对可写入文件（如导出结果文件），只做 `defer f.Close()` 忽略返回值有什么风险？

## 参考解答

1. 先登记 `defer f.Close()`，再登记 `defer gw.Close()`。因为 `defer` 按后进先出执行，退出时会先关闭 `gw`（把缓冲区的压缩数据和校验尾写进 `f`），再关闭底层文件 `f`；顺序写反会导致压缩尾部丢数据。
2. 写入文件的缓冲可能在 `Close()` 时才真正刷盘并返回磁盘满等错误。对写入型文件应在正常路径显式调用 `Flush()` 和 `Close()` 并检查错误，避免把截断的文件当成导出成功。

## 官方参考

- [Go · Defer, Panic, and Recover 博客](https://go.dev/blog/defer-panic-and-recover)
- [Go · 语言规范：Defer 语句](https://go.dev/ref/spec#Defer_statements)
