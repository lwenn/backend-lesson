---
id: pool
title: 连接池预算与池耗尽
summary: 应用扩容后数据库突然拒绝连接，问题出在每个副本的默认池大小。
---

## 从数据库上限倒推

连接池维护一组可以反复借用的数据库连接。一次查询取得连接，执行、读取结果并归还。当所有连接都被借出，新的请求会先在应用内等待，甚至还没发出 SQL 就已超时。若事务里夹着远程调用，等待外部响应的时间也会占用这条连接。

总连接 120，运维预留 20，后台任务预留 20，交易 API 只剩 80。按发布期间最大 8 个实例计算，每实例最多 10 条。连接从 Acquire 到 Release 的整段时间都计入占用。

## 动手验证

```go
cfg, err := pgxpool.ParseConfig(dsn)
if err != nil { return err }
cfg.MaxConns = 10
pool, err := pgxpool.NewWithConfig(ctx, cfg)
if err != nil { return err }
defer pool.Close()
return pool.Ping(ctx)
```

片段用一次 Ping 验证配置，退出时关闭池。真实服务应在启动时建池，整个进程共享。观察 pool.Stat 的 AcquiredConns 和累计 AcquireDuration 的区间增量。借出数长期达到上限时，检查忘记关闭的 Rows、未结束的事务和慢查询，再决定是否扩容。

## 独立练习

每秒 400 请求，每次持有连接 40ms，平均占几条？如果事务里多等支付回调 300ms 呢？

## 参考解答

平均从 16 条升到 136 条，超过总预算。缩短持有时间，检查 Rows.Close 和事务结束，再观测 Acquire 等待。增加池容量可能让排队从应用转移到数据库。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/github.com/jackc/pgx/v5/pgxpool)
