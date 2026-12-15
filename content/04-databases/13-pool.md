---
id: pool
title: 连接池预算与池耗尽
summary: 应用扩容后数据库突然拒绝连接，问题出在每个副本的默认池大小。
---

## 从数据库上限倒推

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

## 独立练习

每秒 400 请求，每次持有连接 40ms，平均占几条？如果事务里多等支付回调 300ms 呢？

## 参考解答

平均从 16 条升到 136 条，超过总预算。缩短持有时间，检查 Rows.Close 和事务结束，再观测 Acquire 等待。增加池容量可能让排队从应用转移到数据库。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/github.com/jackc/pgx/v5/pgxpool)
