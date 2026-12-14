---
id: '2.4'
title: 工程化数据访问
summary: 掌握数据库连接池核心参数调优、游标分页（Cursor）与偏移分页（Offset）对比，以及数据库版本化 Migration 规范。
---

## 游标分页（Cursor） vs 偏移分页（Offset）

深分页会扫描并跳过许多行。用上页末条记录定位下一页，例如 `WHERE id < $1 ORDER BY id DESC LIMIT 20`。使用非唯一时间排序时，同时加入 id 作稳定的次级排序键，并建立匹配索引。

## 数据库连接池（pgxpool）调优

先减去数据库预留连接，再给 API 与 Worker 分配预算。单实例连接上限乘以最大副本数不能超出预算。用等待时长、活跃连接数和数据库 CPU 验证。下面的数值仅用作起点。

```go internal/db/postgres.go
package db

import (
	"context"
	"time"
	"github.com/jackc/pgx/v5/pgxpool"
)

func NewPool(ctx context.Context, dsn string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, err
	}
	cfg.MaxConns = 30                      // 最大活跃连接数
	cfg.MinConns = 5                       // 最小保活连接，避免冷启动建连抖动
	cfg.MaxConnLifetime = 30 * time.Minute // 定期轮换连接，配合数据库主从切换
	cfg.MaxConnIdleTime = 5 * time.Minute  // 释放长时间空闲连接
	cfg.HealthCheckPeriod = 1 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, err
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	return pool, nil
}
```

## 容易忽略的细节

- **严禁手动改线上表结构**：所有 DDL 变更必须通过版本化迁移工具（如 `golang-migrate` 或 `goose`）管理，大表加索引必须使用 `CREATE INDEX CONCURRENTLY` 避免锁表阻塞线上写入。

## 官方参考

- [PostgreSQL · 覆盖索引](https://www.postgresql.org/docs/current/indexes-index-only-scans.html)
