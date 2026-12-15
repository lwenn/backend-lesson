---
id: hotkeys
title: 热键、大键与拆分取舍
summary: 一台分片网络满载，整体 CPU 却很低。
---

## 频率和体积分开测

峰值流量约等于访问次数乘以响应大小。热键可能只是几十字节计数器，大键则可能是低频的座位表。拆分字段可以减少单次回包，但会增加一致性和组装成本。

## 动手验证

```sh
redis-cli TYPE demo:event:7
redis-cli MEMORY USAGE demo:event:7
redis-cli HLEN demo:event:7
redis-cli HMGET demo:event:7 title stock
```

## 独立练习

全量座位图 200KB，每秒 2000 次，详情只需要 2KB。按十进制估算优化前后出口。

## 参考解答

约从 400MB/s 降到 4MB/s，未计协议开销。先按访问模式拆出摘要，稳定字段可用本地只读副本，实时余票应标明时效并在下单时再确认。

## 官方参考

- [redis.io](https://redis.io/docs/latest/commands/memory-usage/)
