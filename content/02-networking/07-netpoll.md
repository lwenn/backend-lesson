---
id: netpoll
title: Netpoller 与读写截止时间
summary: 一万个空闲连接需要一万个阻塞的系统线程吗？
---

## 等待就绪再重试

调用 `conn.Read` 时，若内核接收缓冲区已有数据，可以直接返回。若暂时没数据，运行时把当前 goroutine 与连接上的读等待关联，腾出线程执行别的任务。对端写入、连接关闭、截止时间到达，都可能让这次等待结束。恢复执行时仍需检查 Read 的返回值。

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

net.Pipe 两端在进程内相连。b 保持打开且没有写入，a 也就收不到数据或 EOF。读截止时间到达后，程序应打印 true。若提前关闭 b，读取通常得到 EOF，说明对端正常结束。把读写超时分别记入日志，能区分等待请求体和等待对端接收响应两类故障。

## 独立练习

此实验只模拟截止时间语义，net.Pipe 不经过内核轮询。超时后直接再次读取会等 20ms 吗？

## 参考解答

会立即超时，因为截止时间是绝对时刻，对后续操作继续生效。用零时间清除或重新设定。长连接按实际读写活动续期，不能为每个空闲连接无限保留业务缓存。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/net#Conn)
