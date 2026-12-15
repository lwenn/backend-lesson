---
id: dns
title: DNS 与服务地址变更
summary: 域名已切换，旧实例仍持续收到场次查询。
---

## 解析与连接有各自的生命周期

解析器可能从本地缓存、递归服务器或 hosts 返回地址，记录的 TTL 只控制缓存复用期限。HTTP 客户端复用已建立连接时，甚至无需再次发起解析。

## 动手验证

```sh
getent ahosts localhost
curl -sS -o /dev/null -w 'DNS=%{time_namelookup} connected=%{time_connect} first=%{time_starttransfer}\\n' http://localhost:8080/healthz
```

## 独立练习

在本地 Linux 上比较 localhost 和 127.0.0.1。DNS 耗时接近零能证明线上记录已经全部生效吗？

## 参考解答

不能。命令中的时间从请求开始累计，连接阶段近似为 connected 减 DNS。切换时同时记录新建连接解析到的地址、对端实际地址和连接年龄，旧节点应保留排空时间。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/net#Resolver)
