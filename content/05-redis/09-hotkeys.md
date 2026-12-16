---
id: hotkeys
title: 热键、大键与拆分取舍
summary: 一台分片网络满载，整体 CPU 却很低。
---

## 频率和体积分开测

峰值流量约等于访问次数乘以响应大小。热键可能只是几十字节计数器，大键则可能是低频的座位表。拆分字段可以减少单次回包，但会增加一致性和组装成本。

先把访问频率和返回大小分成两列。一个每秒读取十万次的场次名称可能只占几十字节，按内存排序很难发现。另一张只读几次的座位图可能一次返回数万项，导致同一节点后续请求排队。前者需要减少重复访问，后者需要缩小每次操作的范围。

## 动手验证

```sh
redis-cli TYPE demo:event:7
redis-cli MEMORY USAGE demo:event:7
redis-cli HLEN demo:event:7
redis-cli HMGET demo:event:7 title stock
```

复用对象编码课创建的 Hash。若已过期，先执行 `redis-cli HSET demo:event:7 title Show stock 10`。TYPE 确认值类型，HLEN 返回字段数，HMGET 只取指定字段。MEMORY USAGE 包含对象管理成本，不能直接当作网络响应大小。比较优化前后还需测量回复字节数。

## 独立练习

全量座位图 200KB，每秒 2000 次，详情只需要 2KB。按十进制估算优化前后出口。

## 参考解答

约从 400MB/s 降到 4MB/s，未计协议开销。先按访问模式拆出摘要，稳定字段可用本地只读副本，实时余票应标明时效并在下单时再确认。

## 官方参考

- [redis.io](https://redis.io/docs/latest/commands/memory-usage/)
