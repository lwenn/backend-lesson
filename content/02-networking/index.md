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

从请求建连到协程调度，写出有超时控制、易测试的 Go API。
