---
id: '2.3'
title: 事务、隔离级别与并发锁
summary: 对比事务快照与行锁，判断两个请求争抢同一份库存时，哪些操作会等待，哪些会失败。
---

## 隔离级别与 MVCC 原理

PostgreSQL 默认隔离级别为 **Read Committed（读已提交）**，高一致性场景可提升至 **Repeatable Read（可重复读）**。PostgreSQL 通过 **MVCC（多版本并发控制）** 实现“读不阻塞写、写不阻塞读”：每行数据隐藏记录创建事务 ID（`xmin`）与删除事务 ID（`xmax`），查询时仅读取对当前事务快照可见的版本，避免读写互相加锁。

## 高并发扣库存防超卖实战（悲观锁 vs 乐观锁）

单独读取余量后再无条件扣减会出现竞态。把库存条件写进 UPDATE 并检查影响行数，也可以先 SELECT ... FOR UPDATE 再做复杂校验。两者写入都会竞争行锁。下面用通用 SKU 表演示，项目实战则使用 events 表。

```go internal/inventory/deduct.go
package inventory

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5/pgxpool"
)

var ErrOutOfStock = errors.New("insufficient stock")

// DeductStockAtomic 方案一（推荐）：单条原子 SQL 扣减库存，利用行锁天然防超卖
func DeductStockAtomic(ctx context.Context, pool *pgxpool.Pool, skuID int64, qty int) error {
	if qty < 1 { return errors.New("invalid quantity") }
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) // 若未 Commit，defer 自动回滚

	// 核心：将 stock >= $1 放进 WHERE 条件，由数据库行锁保证原子性
	tag, err := tx.Exec(ctx,
		"UPDATE skus SET stock = stock - $1, updated_at = NOW() WHERE id = $2 AND stock >= $1",
		qty, skuID,
	)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrOutOfStock
	}

	// 同事务内插入订单记录...
	return tx.Commit(ctx)
}
```

## 容易忽略的细节

- **死锁成因与预防**：事务 A 先锁商品 1 再锁商品 2，事务 B 先锁商品 2 再锁商品 1 即产生死锁。批量锁多行记录时，务必在代码中**按主键 ID 升序排序后再加锁**。
- **长事务禁忌**：绝对不要在数据库事务（`BEGIN ... COMMIT`）内部调用外部 HTTP 接口或发短信，这会长时间占用行锁与连接池，导致整个系统雪崩。

## 官方参考

- [PostgreSQL · 事务隔离](https://www.postgresql.org/docs/current/transaction-iso.html)
