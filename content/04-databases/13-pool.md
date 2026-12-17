---
id: pool
title: 连接池预算与池耗尽
summary: 应用扩容后数据库突然拒绝连接，问题出在每个副本的默认池大小。
---

## 为什么不能每个请求新建连接，也不能开得太大

每建立一条 PostgreSQL 连接，不仅要走 TCP 三次握手（若启用 TLS 还要外加几毫秒握手），PostgreSQL 服务端还会为每条连接派生一个独立的后台进程（Backend Process），额外消耗数 MB 到十几 MB 内存并加剧 CPU 上下文切换。因此应用进程启动时必须创建一个长驻**连接池**，由所有请求复用。

```text 连接池借还生命周期与耗尽排队示意
API 请求 ──▶ pool.Acquire() ──▶ [借出连接 1..10] ──▶ 执行 SQL ──▶ Release()
                  │
                  └─ 当 10 条全忙时: 新请求进入等待队列 ──▶ 超过 ctx 超时报 pool wait timeout
                  (若事务里夹带外部 HTTP 调用，占用时长会从几毫秒拉长到几百毫秒!)
```

同时，连接池绝不是越大越好。假设数据库 `max_connections = 120`，从全局上限倒推单实例预算：

- 运维诊断与监控预留：`20` 条
- 后台异步 Worker 预算：`20` 条
- 留给交易 API 的总预算：`120 - 20 - 20 = 80` 条
- 滚动发布峰值最多同时存活 `8` 个 API 实例，则每个实例上限为：`80 / 8 = 10` 条。

如果每个实例随便按默认值或拍脑袋设成 `30` 或 `50`，只要发布期间扩容或流量冲高，数据库瞬间就会报 `FATAL: sorry, too many clients already`。

## 动手验证

下面用 `pgxpool` 演示按预算配置单实例 `MaxConns = 10`，并通过 `pool.Stat()` 观测连接池运行指标（真实服务应在进程启动时创建并全局复用一个 `*pgxpool.Pool`）：

```go internal/db/pool_check.go
package db

import (
	"context"
	"log"

	"github.com/jackc/pgx/v5/pgxpool"
)

func CheckPoolBudget(ctx context.Context, dsn string) error {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return err
	}
	cfg.MaxConns = 10 // 80 总预算 / 最多 8 个 API 副本 = 10

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return err
	}
	defer pool.Close()

	if err := pool.Ping(ctx); err != nil {
		return err
	}
	stat := pool.Stat()
	log.Printf("acquired=%d idle=%d max=%d acquire_wait=%s",
		stat.AcquiredConns(), stat.IdleConns(), stat.MaxConns(), stat.AcquireDuration())
	return nil
}
```

排查线上连接池打满时，优先盯紧三个信号：`AcquiredConns` 是否长期贴近 `MaxConns`、单位时间内 `AcquireDuration` 增量是否飙升，以及代码里是否漏调了 `rows.Close()` 或 `defer tx.Rollback(ctx)` 导致连接只借不还。

## 独立练习

根据排队论（利特尔法则 `L = λ × W`）：
1. 若系统每秒处理 `400` 个数据库请求，每次持有连接 `40ms`，平均同时占用多少条连接？
2. 如果开发不小心在事务里多等了一次 `300ms` 的支付回调，平均占用连接数会涨到多少？

## 参考解答

1. `400 req/s × 0.04 s = 16` 条连接，完全在 `80` 条总预算内。
2. 持有时间变成 `340ms`，平均需要 `400 × 0.34 = 136` 条连接，直接击穿数据库 `80` 条可用上限。根治方法不是盲目调大 `MaxConns`（只会把排队压力转移到数据库 CPU/锁上），而是把外部 RPC 移出事务与连接生命周期，并严格清理未关闭的 `Rows` 与慢 SQL。

## 官方参考

- [Go pkg · pgxpool 连接池配置与指标](https://pkg.go.dev/github.com/jackc/pgx/v5/pgxpool)
- [PostgreSQL · 并发连接与资源配置](https://www.postgresql.org/docs/current/runtime-config-connection.html)
