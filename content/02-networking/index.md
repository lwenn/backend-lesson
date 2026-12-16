---
title: 网络与通信原理
summary: TCP、HTTP、超时与流式通信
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

从查询一张订单开始，沿着域名解析、TCP 建连、TLS 协商和 HTTP 处理逐步定位等待。用本机实验区分连接失败与服务返回错误，再给调用链分配超时。完成后应能根据通信方向、传输成本和断线恢复要求选择合适的协议。
