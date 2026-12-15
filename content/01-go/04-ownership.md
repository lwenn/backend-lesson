---
id: ownership
title: 切片别名与内存所有权
summary: 票务网关复用接收缓冲区，异步记录的订单号为什么变成下一批数据？
---

## 复制的只是描述符

切片值包含底层数组引用、长度与容量。把切片发进 Channel 时复制这个值，接收方仍能看到原数组。append 是否重新分配取决于剩余容量，测试刚好触发扩容时会掩盖问题。

传递只读快照可以在交接点复制，也可以约定独占移交并让生产者停止写入。若元素自身带指针，浅复制仍会共享指向的对象。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"fmt"
	"slices"
)

func main() {
	buf := []byte("A42")
	borrowed := buf[:]
	saved := slices.Clone(buf)
	copy(buf, "B19")
	fmt.Printf("%s %s\n", borrowed, saved)
}
```

## 独立练习

预测输出，再把 Clone 换成 buf[:3:3]。限制容量能否阻止 copy 改写旧订单号？

## 参考解答

原输出 B19 A42。三下标切片只约束后续追加可用的容量，直接改写现有位置仍共享数组，两处都会读到 B19。对大响应仅保留几个字节时，复制小片段还能让整块内存尽早释放。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/slices)
