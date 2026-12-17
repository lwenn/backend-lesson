---
id: socket
title: Socket、监听队列与文件描述符
summary: 从操作系统的视角看一条连接：五元组如何区分十万并发、半连接与全连接队列为何会溢出、以及文件描述符耗尽的排查步骤。
---

## 什么是 Socket，一个 8080 端口如何接十万连接

在操作系统内核眼里，网络读写和读写本地磁盘文件一样，都通过一个叫**文件描述符（FD，File Descriptor）**的整数编号来操作，而网络用的描述符就叫 **Socket（套接字）**。

初学者常问：“服务端只监听了 `8080` 一个端口，难道同时只能服务一个客户端吗？”并不是！内核通过**五元组**来唯一标识每一条连接：

```text 内核如何区分连接到同一 8080 端口的两位买家
连接 1: (TCP, 服务端IP:8080, 买家A_IP:51001)  ──▶ 分配独立已连接描述符 fd=12
连接 2: (TCP, 服务端IP:8080, 买家A_IP:51002)  ──▶ 分配独立已连接描述符 fd=13 (同IP不同端口也是新连接!)
监听套: (TCP, 服务端IP:8080, *:*)             ──▶ 专门等待新握手，本身永远占用 fd=3
```

## 内核两段排队队列：SYN Queue 与 Accept Queue

服务端启动 `net.Listen` 时，内核依次执行 `socket() → bind() → listen()`；随后业务协程在一个循环里不断调用 `accept()` 领走新连接。在**客户端发来 `SYN`** 与 **Go 代码 `accept()` 领走连接**之间，内核维护着两个极易成为高并发瓶颈的队列：

```text 服务端监听 Socket 内部双队列流转
客户端 SYN ──▶ [1. 半连接队列 SYN Queue]  (收到 SYN 但三次握手未完成；受 SYN Flood 攻击时易打满)
                     │ (收到客户端最后 ACK，握手完成)
                     ▼
               [2. 全连接队列 Accept Queue] (上限 = min(应用传入的 backlog, 内核 net.core.somaxconn))
                     │
               Go 进程调用 Accept() 取走连接，返回新的已连接 FD
```

由此会产生两类经典生产故障：
- **全连接队列溢出**：当秒杀瞬间大量连接完成三次握手，而你的 Go 进程恰好被锁/GC 卡住来不及 `Accept()`，全连接队列就会打满。默认（`tcp_abort_on_overflow=0`）下内核会静默丢弃后续 `ACK` 让客户端不断超时重试；若设为 `1` 则直接回 `RST` 断连。
- **文件描述符（FD）耗尽**：一个进程能同时打开的 FD 数量受限于 `ulimit -n`（软硬限制，老系统默认常只有 `1024`）。记住：**入站买家连接 + 出站数据库/Redis 连接 + 打开的日志文件/管道，全部共用这一个 `1024` 配额**！一旦用光，`Accept()` 会立刻报错 `too many open files` 拒绝新连接。

## 动手验证

启动本机 Go 服务（`8080` 端口）后，使用下方命令分别观察全连接队列水位和进程当前打开的 FD 占用情况：

```sh Linux 终端（先通过 ss -lntp 查出 PID）
ss -lntp 'sport = :8080'
ls /proc/$PID/fd | wc -l
grep 'Max open files' /proc/$PID/limits
```

```sh macOS 终端（使用 lsof 查看监听状态与进程打开的句柄数）
lsof -iTCP:8080 -sTCP:LISTEN
lsof -p $PID | wc -l
ulimit -n
```

在 Linux `ss -lnt` 输出的 `LISTEN` 行中：**`Recv-Q` 表示当前全连接队列里排着多少个等待 `Accept()` 的连接，`Send-Q` 表示该队列允许的最大容量**。排查高并发连接失败时，不要只看 CPU 占比，把 `Recv-Q` 和当前进程 FD 数量拉出来一比就能立刻定位。

## 独立练习

监控看到 `8080` 端口的 `Recv-Q` 频繁逼近 `Send-Q`，同时应用日志持续打印 `accept: too many open files`。此时仅仅把内核 `net.core.somaxconn` 调大到 `4096` 能解决问题吗？正确的排查顺序是什么？

## 参考解答

不能，调大队列只是允许更多“还没被 Go 进程取走”的连接在内核多等一会儿，甚至还会因为队列太大让买家等超时。正确步骤是：① 先用 `lsof -p $PID` 或 `/proc/$PID/fd` 分类统计到底是“入站连接卡死”、“出站连接泄漏（如忘了关 `resp.Body`）”还是“本地文件没关”耗尽了 FD；② 修复泄漏或性能瓶颈让 `Accept()` 与请求尽快释放；③ 最后再结合峰值并发预算，在 systemd/容器启动配置里合理调高 `LimitNOFILE`（例如 `65535`）以及 `somaxconn`。

## 官方参考

- [Linux man-pages · accept(2) 与监听队列](https://man7.org/linux/man-pages/man2/accept.2.html)
- [Linux man-pages · listen(2) backlog 与 somaxconn](https://man7.org/linux/man-pages/man2/listen.2.html)
