---
id: redis-loop
title: 事件循环与慢命令
summary: 订单缓存只有一条昂贵命令，为什么所有读请求都开始排队？
---

## 共享执行时间

Redis 可用多个线程处理部分网络工作，但常见命令执行仍在共享的主线程上串行推进。一次遍历或大响应的构造会推迟其他连接得到处理的时刻。

例如一个操作在主线程上占用 25ms，期间每秒仍有 4000 条新命令到达，那么约有 100 条命令可能排在它后面。即使后面每个 GET 只需几十微秒，客户看到的耗时也会包含前面的等待。整体 CPU 平均值还可能被其他空闲核心拉低。

## 动手验证

```sh
redis-cli INFO commandstats
redis-cli SLOWLOG LEN
redis-cli LATENCY LATEST
```

commandstats 按命令聚合调用次数和执行时间，适合对比两个时点。SLOWLOG 主要记录实际执行阶段，不包含客户端的全部网络和排队时间。LATENCY LATEST 依赖延迟监控配置，结果为空时先确认采样是否启用。找不到慢命令时，还应查看连接池等待和响应大小。

## 独立练习

某命令独占执行 40ms，同一时段每秒到达 5000 个请求，粗略估计影响范围。慢日志为空是否能排除 Redis 路径？

## 参考解答

约有 200 次到达可能排队。慢日志主要计命令执行，不含客户端池等待和完整网络往返，还受阈值影响。结合客户端超时分布和命令统计核对。

## 官方参考

- [redis.io](https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/latency/)
