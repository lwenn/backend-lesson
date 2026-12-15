---
id: defer
title: defer、panic 与资源回收
summary: 批量导出订单时，每个循环都写了 defer Close，为什么仍可能耗尽文件描述符？
---

## 返回边界决定释放时刻

defer 在所属函数退出时逆序执行，注册时求值实参，闭包则可读取稍后变化的变量。把单批资源操作拆成独立函数可让关闭动作及时发生。

recover 必须在同一 goroutine 的延迟函数中直接调用。HTTP 中间件接不住后台 worker 的 panic，任务边界还需记录失败并决定是否重试。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"fmt"
)

func export() {
	n := 1
	defer fmt.Println("arg", n)
	defer func() { fmt.Println("closure", n) }()
	n = 2
}
func main() { export() }
```

## 独立练习

预测打印顺序。如果导出函数创建压缩写入器和文件，哪一个应先关闭？关闭失败怎么办？

## 参考解答

先 closure 2，再 arg 1。先关闭压缩器写完尾部，再关底层文件。成功路径检查 Flush 和 Close 返回值，必要时合并错误，避免把截断的归档标记为成功。

## 官方参考

- [go.dev](https://go.dev/blog/defer-panic-and-recover)
