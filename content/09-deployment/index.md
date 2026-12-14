---
title: 容器与服务部署
summary: Docker、Linux、Nginx 与 HTTPS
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

从容器进程、资源上限与镜像，到反向代理和 TLS 证书。
