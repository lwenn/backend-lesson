---
title: 网络与通信原理
summary: 从零看懂 TCP/IP、DNS、Socket、epoll、TLS、HTTP/1~3、超时预算与 gRPC
icon: network
tone: blue
quiz:
  question: 下游变慢，goroutine 数不断增长，第一步该改哪里？
  answers:
  - 给调用增加截止时间，并限制并发
  - 为每次请求多开一些 goroutine
  - 去掉超时，让任务都等到成功
  correct: A
  explanation: 有界并发约束在途工作量，Context 让下游有机会及时结束。先记录等待时长和并发数，再判断数据库能否承受更多请求。
---

网络模块按**“自底向上、贴合一次真实请求的执行流”**分成四个阶段循序渐进：先用第 1 课看懂 IP、端口与 TCP/IP 四层模型全景；接着第 2–5 课走完寻址（DNS）、建连（TCP 握手与可靠传输）、拆包（消息边界）和内核队列（Socket 与 FD）；然后第 6–7 课理解单机高并发基石（`epoll` 与 Go Netpoller）；最后第 8–15 课打通加密（TLS 1.3）、HTTP/1.1~3、全链路超时预算与 SSE / Protobuf / gRPC 实战。