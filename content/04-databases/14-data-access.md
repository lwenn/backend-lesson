---
id: '2.4'
title: 工程化数据访问
summary: 掌握数据库连接池核心参数调优、游标分页（Cursor）与偏移分页（Offset）对比，以及无阻塞创建索引规范。
---

## 游标分页（Cursor） vs 偏移分页（Offset）

列表接口最常见的隐患是深度翻页性能雪崩。传统偏移分页 `OFFSET 100000 LIMIT 20` 表面只返回 20 条，实际上数据库仍要扫描并丢弃前面 10 万条记录；在实时插入的场景下，前面新增一笔订单还会导致下一页出现重复数据。

游标分页（Keyset Pagination）把上一页末尾记录的排序键带回服务端，直接利用 B+ 树索引精准跳到断点继续向后读：

| 维度 | 偏移分页（`OFFSET` / `LIMIT`） | 游标分页（Keyset Cursor） |
| --- | --- | --- |
| 查询第 5000 页耗时 | 线性退化（扫描并丢弃前 10 万行） | 恒定 `O(log N)`（索引直接定位） |
| 并发写入漂移 | 前页插删行导致本页重复或漏行 | 始终紧接上条记录，不重不漏 |
| 任意跳页能力 | 支持“直接跳到第 88 页” | 仅适合“上一页 / 下一页 / 下拉加载” |
| SQL 写法要点 | `ORDER BY created_at DESC LIMIT 20 OFFSET 100` | `WHERE (created_at, id) < ($1, $2) ORDER BY created_at DESC, id DESC LIMIT 20` |

如果按非唯一字段（如 `created_at`）排序，必须把唯一主键 `id` 拼成元组比较 `(created_at, id) < ($1, $2)` 并建立匹配的 `(user_id, created_at DESC, id DESC)` 联合索引，防止同一微秒内写入的多笔订单在翻页边界被跳过。

## 数据库连接池（pgxpool）完整调优

承接[上一课的连接预算计算](#read/pool)（交易 API 总预算 80 条、滚动发布峰值最多 8 个副本，每副本上限 `MaxConns = 10`），下面给出生产可用的 `pgxpool` 初始化配置：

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
	cfg.MaxConns = 10                      // 80 可用预算 / 8 个最大实例 = 10
	cfg.MinConns = 2                       // 最小保活连接，避免冷启动建连抖动
	cfg.MaxConnLifetime = 30 * time.Minute // 定期轮换连接，配合数据库主从切换与内存回收
	cfg.MaxConnIdleTime = 5 * time.Minute  // 释放低峰期多余空闲连接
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

配置细节需要注意三点：

- `MinConns` 不宜盲目设成等于 `MaxConns`，留出弹性伸缩空间，避免平时大量空闲连接占用数据库进程内存；
- 滚动发布期间新旧 Pod 会短暂同时在线，计算实例总数时要按**峰值并行副本数**而不是稳态副本数算；
- `MaxConnLifetime` 加上少量随机抖动，可以防止所有实例的池连接在同一秒集体过期重建。

## 无阻塞在线建索引与变更规范

线上给千万级 `orders` 表执行常规 `CREATE INDEX` 会持有 `SHARE` 锁，期间所有 `INSERT`/`UPDATE`/`DELETE` 写入都会被卡死。在生产库必须评估使用 `CREATE INDEX CONCURRENTLY`：

- 它分两次扫描表，几乎不阻塞业务写入，但总耗时更长、占用更多 I/O；
- **不能放在显式事务块（`BEGIN ... COMMIT`）中执行**，使用 SQL 迁移工具时需关闭单文件事务包裹；
- 如果中途失败（例如建唯一索引发现历史重复数据），PostgreSQL 会留下一条标记为 `INVALID` 的废索引，只拖慢写入却不服务查询，必须先排查清理并用 `DROP INDEX CONCURRENTLY` 删掉重建。

```sql 检查是否存在失效索引
SELECT indexrelid::regclass AS index_name, indisvalid
FROM pg_index
WHERE NOT indisvalid;
```

## 官方参考

- [Go pkg · pgxpool 连接池文档](https://pkg.go.dev/github.com/jackc/pgx/v5/pgxpool)
- [PostgreSQL · 在线并发构建索引](https://www.postgresql.org/docs/current/sql-createindex.html#SQL-CREATEINDEX-CONCURRENTLY)
- [PostgreSQL · LIMIT 与 OFFSET 行为](https://www.postgresql.org/docs/current/queries-limit.html)
