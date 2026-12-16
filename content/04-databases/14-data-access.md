---
id: '2.4'
title: 工程化数据访问
summary: 掌握数据库连接池核心参数调优、游标分页（Cursor）与偏移分页（Offset）对比，以及数据库版本化 Migration 规范。
---

## 游标分页（Cursor） vs 偏移分页（Offset）

深分页会扫描并跳过许多行。用上页末条记录定位下一页，例如 `WHERE id < $1 ORDER BY id DESC LIMIT 20`。使用非唯一时间排序时，同时加入 id 作稳定的次级排序键，并建立匹配索引。

页码模式适合需要直接跳到指定页且数据变化不大的列表。若每页 20 条，查询第 5001 页可能要先跳过 10 万条。游标模式把上次读到的排序键带回服务端，索引可以从那个位置继续。若按时间排序且大量订单同秒写入，还需把 ID 一起放进游标，避免跳过同一时间的其余订单。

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
	cfg.MaxConns = 30                      // 池内最大总连接数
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

代码里的 30 是示例池容量。按上一节可用 80 条、最多 8 个实例的条件，应把 MaxConns 改为 10 或更小。MinConns 决定维持多少条连接以减轻首次建立的等待。滚动发布时新旧实例会同时存在，计算上限时要把它们一起算进去。

## 容易忽略的细节

把变更保存在有版本号的迁移文件中，先在练习库重放并测量等待时间。PostgreSQL 常规建索引会阻塞表上的写入。需要继续接收写入时，可评估 `CREATE INDEX CONCURRENTLY`。它需要多次扫描，不能放在事务块内，失败后还应检查是否留下无效索引。

## 官方参考

- [PostgreSQL · 覆盖索引](https://www.postgresql.org/docs/current/indexes-index-only-scans.html)
