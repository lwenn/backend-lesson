---
id: socket
title: 监听队列与文件描述符
summary: 服务还在监听，新增连接却开始失败。
---

## 监听与已连接套接字

监听描述符等待连接，Accept 返回新的连接描述符。内核中握手完成、应用尚未接受的连接会排队。进程耗尽描述符时，即使 CPU 空闲，也无法继续接受连接。

## 动手验证

```sh
# Linux，PID 取实际服务进程号
ss -lnt 'sport = :8080'
ls /proc/$PID/fd | wc -l
grep 'open files' /proc/$PID/limits
```

## 独立练习

监听套接字 Recv-Q 持续接近 Send-Q，同时日志出现 too many open files。只增加队列长度有用吗？

## 参考解答

它只能暂存更多等待者。先按文件、入站连接、出站连接分类查看占用趋势，核实 HTTP 响应体和数据库游标是否及时关闭，再按峰值并发和资源预算调整进程限制。

## 官方参考

- [man7.org](https://man7.org/linux/man-pages/man2/accept.2.html)
