---
title: Go 与工程基础
summary: Go 语法、单元测试与本地开发环境
icon: terminal
tone: green
quiz:
  question: 停止 Go 进程后，curl 报连接失败。为什么访问不存在的路径却能收到 404？
  answers:
    - 404 是由 TCP 协议直接返回的
    - 404 表示已有 HTTP 服务处理了这次请求
    - 两者都表明服务进程没有启动
  correct: B
  explanation: 连接失败可能发生在建立 TCP 连接时。404 是 HTTP 响应，说明已有服务接收请求，但没有找到目标资源。
---

写一个最小 HTTP 服务，为库存函数补上边界测试，再按需启动本地依赖。
