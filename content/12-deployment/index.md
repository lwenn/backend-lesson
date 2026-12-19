---
title: 容器与服务部署
summary: Linux、Docker、Nginx 与 HTTPS
icon: box
tone: green
quiz:
  question: Compose 的 API 容器内，怎样连接同一网络的 postgres 服务？
  answers:
  - 默认使用 127.0.0.1:5432
  - 每次重启后复制容器 IP
  - 使用服务名 postgres 和容器端口 5432
  correct: C
  explanation: 每个普通容器有自己的网络命名空间。Compose 网络可用服务名解析对端，访问容器内部端口。
---

把同一个 Go 进程从本机终端移到受管理的运行环境，观察工作目录、用户、资源限额和网络地址如何变化。构建可复现的镜像，通过 Nginx 接入 HTTPS，并分别验证应用、代理和证书处理是否正常。
