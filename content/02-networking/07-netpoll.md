---
id: netpoll
title: Netpoller 与读写截止时间
summary: 一万个空闲连接需要一万个阻塞的系统线程吗？
---

## 等待就绪再重试

对受支持的网络描述符，Go 在非阻塞读取暂不可用时挂起当前 goroutine，运行时用 epoll 等机制等待就绪，再调度它重新读取。就绪不保证读到完整消息。普通文件和某些系统调用行为不同。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"errors"
	"fmt"
	"net"
	"os"
	"time"
)

func main() {
	a, b := net.Pipe()
	defer a.Close()
	defer b.Close()
	a.SetReadDeadline(time.Now().Add(20 * time.Millisecond))
	_, err := a.Read(make([]byte, 1))
	fmt.Println(errors.Is(err, os.ErrDeadlineExceeded))
}
```

## 独立练习

此实验只模拟截止时间语义，net.Pipe 不经过内核轮询。超时后直接再次读取会等 20ms 吗？

## 参考解答

会立即超时，因为截止时间是绝对时刻，对后续操作继续生效。用零时间清除或重新设定。长连接按实际读写活动续期，不能为每个空闲连接无限保留业务缓存。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/net#Conn)
