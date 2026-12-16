---
id: dns
title: DNS 与服务地址变更
summary: 域名已切换，旧实例仍持续收到场次查询。
---

## 解析与连接有各自的生命周期

在地址 `https://tickets.example/orders/42` 中，应用拿到的是主机名。建立连接需要具体的目标 IP。系统解析器通常先按本机规则查 hosts 或缓存，必要时向递归解析器提问。递归解析器可以复用已有答案，也可以沿域名委派找到权威服务器。A 记录给出 IPv4 地址，AAAA 记录给出 IPv6 地址，可能得到多个候选地址。

假设旧地址在 10:00 被缓存，剩余有效期 60 秒。10:00:10 修改权威记录后，这份缓存可能再用 50 秒。在修改的同时调低 TTL 不会追回已经发出的旧答案。要加速计划内切换，需提前降低 TTL，并等此前的缓存周期过去。

解析器可能从本地缓存、递归服务器或 hosts 返回地址，记录的 TTL 只控制缓存复用期限。HTTP 客户端复用已建立连接时，甚至无需再次发起解析。

## 动手验证

```sh
getent ahosts localhost
curl -sS -o /dev/null -w 'DNS=%{time_namelookup} connected=%{time_connect} first=%{time_starttransfer}\\n' http://localhost:8080/healthz
```

`getent` 走系统名称服务，结果可能直接来自 hosts。先启动第一课的本地服务。若三项分别是 0.002、0.005、0.025 秒，解析约花 2ms，连接约花 3ms，连接完成到收到第一个字节约花 20ms。这 20ms 包含请求传输、服务排队和处理，不能全部算成数据库时间。每次启动独立 curl 进程都没有上一次的连接池。

## 独立练习

在本地 Linux 上比较 localhost 和 127.0.0.1。DNS 耗时接近零能证明线上记录已经全部生效吗？

## 参考解答

不能。命令中的时间从请求开始累计，连接阶段近似为 connected 减 DNS。切换时同时记录新建连接解析到的地址、对端实际地址和连接年龄，旧节点应保留排空时间。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/net#Resolver)
