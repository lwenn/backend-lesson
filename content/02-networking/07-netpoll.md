---
id: netpoll
title: Netpoller 与读写截止时间
summary: 为什么 Go 代码写起来像同步阻塞的 conn.Read，底层却享受了 epoll 的高并发性能？并掌握绝对截止时间与续期写法。
---

## Go 如何把异步轮询藏在同步代码背后

原生 `epoll` 写起来需要到处维护回调和状态机，代码极难阅读。Go 标准库把非阻塞 Socket、`epoll/kqueue` 和 GMP 调度器捏合在一起，做成了内置网络轮询器——**Netpoller**。对受支持的网络描述符（TCP/UDP/Unix Socket），你的 Go 代码只需按人类最直观的同步逻辑写 `n, err := conn.Read(buf)`，底层实际按四步流转：

```text Go Netpoller 挂起与唤醒机制
Goroutine G1 调用 conn.Read(buf)
  ├── 情况 A: 内核接收缓冲区已有数据 ──▶ 直接拷进 buf 返回，不切换协程
  └── 情况 B: 内核返回 EAGAIN（对端还没发数据）
        ▼
      1. Netpoller 将 conn 的 FD 注册进 epoll/kqueue（边缘触发）
      2. 运行时调用 gopark 把 G1 挂起（状态变为 waiting），OS 线程 M 立刻脱身去跑队列里的 G2！
        ▼
      3. 当数据抵达 / 对端关闭 / 超时时间到达，后台轮询线程拿到就绪事件
      4. 调用 goready 把 G1 放回可运行队列；G1 恢复后重新 Read() 拿到数据！
```

要注意两个重要边界：
1. **普通磁盘文件不走 Netpoller**：由于历史操作系统设计差异，普通本地文件的阻塞读写无法靠 `epoll` 异步通知；Go 协程写本地大文件卡住时，OS 线程 `M` 会跟着一起阻塞，运行时只能另外拉起或唤醒备用线程来接管队列里其他任务。
2. **Deadline 是绝对墙上时刻，不是相对时长**：`conn.SetReadDeadline(time.Now().Add(2 * time.Second))` 设定的是一个具体的到期时间点。**只要这个时刻一过，后续每一次 `Read` 都会瞬间返回超时报错，直到你重新刷新 Deadline（或传入零值 `time.Time{}` 解除限制）**。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。本实验建立真实的回环 TCP 连接（真正经过操作系统内核与 Netpoller，而不是进程内内存管道），演示**超时触发、未刷新立刻报错、以及刷新截止时间后成功读完数据**：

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
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		panic(err)
	}
	defer ln.Close()

	// 模拟慢速服务端：建连后等 60ms 才发送响应
	go func() {
		srv, err := ln.Accept()
		if err != nil {
			return
		}
		defer srv.Close()
		time.Sleep(60 * time.Millisecond)
		_, _ = srv.Write([]byte("TICKET-OK"))
	}()

	cli, err := net.Dial("tcp", ln.Addr().String())
	if err != nil {
		panic(err)
	}
	defer cli.Close()

	// 1. 设 20ms 绝对读截止时间，必然先超时
	_ = cli.SetReadDeadline(time.Now().Add(20 * time.Millisecond))
	buf := make([]byte, 32)
	_, err = cli.Read(buf)
	fmt.Println("1st read timeout:", errors.Is(err, os.ErrDeadlineExceeded))

	// 2. 若不刷新截止时间，立刻再读会 0ms 直接失败！
	start := time.Now()
	_, err = cli.Read(buf)
	fmt.Printf("2nd read without reset: timeout=%v cost=%v\n", errors.Is(err, os.ErrDeadlineExceeded), time.Since(start))

	// 3. 重新设置未来 100ms 的截止时间，成功等来服务端数据
	_ = cli.SetReadDeadline(time.Now().Add(100 * time.Millisecond))
	n, err := cli.Read(buf)
	fmt.Printf("3rd read after reset: %q err=%v\n", buf[:n], err)
}
```

运行后能直观看到第 2 次读取几乎花费 0 微秒就立刻报超时，第 3 次刷新后等剩下的几十毫秒顺利收到了 `"TICKET-OK"`。在实际长连接服务中，每成功读完一帧消息就要顺延一次 `SetReadDeadline`，这样活跃连接永远不会掉线，而安静装死的“僵尸连接”会在到期后自动断开释放 FD。

## 独立练习

如果一个客户端想为长连接设置“10 秒内没收到任何消息就断开”，但只把 `SetReadDeadline(time.Now().Add(10 * time.Second))` 写在刚 `Accept()` 成功的那一行，而循环内部忘了更新它，上线后会发生什么？

## 参考解答

不管这条连接多么活跃，只要建连过去正好 10 秒，正在执行 `Read()` 的那次调用就会准时报错超时并把正常业务连接误杀断开！正确写法是在每次 `for` 循环调用 `Read()` 之前都重新执行一次 `conn.SetReadDeadline(time.Now().Add(idleTimeout))`，实现滑动空闲超时检测。

## 官方参考

- [Go · net.Conn 接口与 Deadline 说明](https://pkg.go.dev/net#Conn)
- [Go · runtime netpoller 源码实现说明](https://cs.opensource.google/go/go/+/master:src/runtime/netpoll.go)
