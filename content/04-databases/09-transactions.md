---
id: '2.3'
title: 事务、隔离级别与并发锁
summary: 对比事务快照与行锁，判断两个请求争抢同一份库存时，哪些操作会等待，哪些会失败。
---

## 隔离级别与 MVCC 原理

下单涉及扣减余票和创建订单。把它们放在一次事务里，才能在插入失败时回滚扣减。原子性解决的是哪些修改一起生效，隔离性解决的是并发请求可以看到哪些数据。两个事务都读到库存 1，分别写入 0，各自都可能完整提交，仍然会产生两笔订单。

PostgreSQL 的多版本并发控制为更新前后的行保留不同版本。普通查询按快照判断哪些事务的修改可见。默认 READ COMMITTED 为每条语句取新快照，REPEATABLE READ 让同一事务的普通读取使用稳定快照。读者通常能读取旧版本而不等写者提交，两个写者更新同一行仍会互相等待。

稳定快照也无法单独保证所有跨行约束。例如两名值班员分别看到两人在岗，随后各自更新自己的记录为离岗。要保证至少一人在岗，可锁定共同的排班记录，或采用 SERIALIZABLE 并正确处理整个事务重试。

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

假设最后一张票正在被甲购买。乙执行同一条条件更新时先等待。默认读已提交下，甲提交后乙会针对最新版本重新判断余量，此时条件不成立，更新零行。若甲回滚，乙仍能扣票。若用版本号实现乐观锁，更新零行也可能只是版本已过期，应重新读取并区分售罄和冲突。

## 容易忽略的细节

- **死锁成因与预防**：事务 A 先锁商品 1 再锁商品 2，事务 B 先锁商品 2 再锁商品 1 即产生死锁。批量锁多行记录时，务必在代码中**按主键 ID 升序排序后再加锁**。
- **长事务禁忌**：绝对不要在数据库事务（`BEGIN ... COMMIT`）内部调用外部 HTTP 接口或发短信，这会长时间占用行锁与连接池，导致整个系统雪崩。

## 官方参考

- [PostgreSQL · 事务隔离](https://www.postgresql.org/docs/current/transaction-iso.html)
