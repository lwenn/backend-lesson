---
id: integration
title: 数据库集成测试与隔离
summary: 单测通过，生产却在第二次插入幂等键时返回内部错误。
---

## 用真实约束检验错误处理

> 工作目录：SQL 实验连接本地 PostgreSQL 练习库；Go 集成测试位于 GoTicket 工程 `internal/repository/order_repo_test.go`。

内存 `map` 模拟仓储时，重复写入往往只是覆盖原值或返回一个自定义错误；而在真实的 PostgreSQL 中，违反 `UNIQUE (user_id, idempotency_key)` 约束不仅会返回错误码 **`23505`**（`unique_violation`），还会让**当前整个事务立即进入 aborted 状态**——在执行 `ROLLBACK` 或 `ROLLBACK TO SAVEPOINT` 之前，该事务里的任何后续查询都会被数据库直接拒绝。

集成测试要使用与生产相同主版本的 PostgreSQL（例如 `postgres:16-alpine`），通过迁移建好真实约束后，同时验证三件事：返回的错误类型是否为 `23505`、事务/连接池是否仍可继续服务、以及最初写入的有效订单是否原样保留。

## 准备与目标

在全新练习库运行 [初始化脚本](#read/2.5)，确认用户 `1`、`2` 和场次 `1` 已存在。先在交互式 `psql` 会话逐条执行下面的 SQL，直观观察唯一冲突与保存点（SAVEPOINT）恢复行为；出错后可以输入 `\errverbose` 查看完整的 `SQLSTATE: 23505`。

## 动手验证：psql 唯一冲突与 SAVEPOINT

```sql psql 交互式实验（在运行过 001 迁移的练习库内执行）
BEGIN;
INSERT INTO orders(user_id,event_id,status,idempotency_key) VALUES(1,1,'PENDING','case-7');
SAVEPOINT retry;
INSERT INTO orders(user_id,event_id,status,idempotency_key) VALUES(1,1,'PENDING','case-7');
ROLLBACK TO retry;
SELECT count(*) FROM orders WHERE idempotency_key='case-7';
ROLLBACK;
```

`SAVEPOINT retry;` 在第一条有效记录之后建立恢复点。第二条语句违反 `(user_id, idempotency_key)` 唯一约束后，如果不退回保存点，随后的 `SELECT` 就会报错 `current transaction is aborted`。执行 `ROLLBACK TO retry;` 只撤销保存点之后的失败插入，因此仍然能查到计数 `1`；最后的 `ROLLBACK;` 才会清空整次实验，不留脏数据。

## 在 Go 测试中验证 `23505` 与测试隔离

在 GoTicket 工程中编写集成测试时，不要直接拿 `err.Error()` 字符串做子串匹配，而应使用 `errors.As` 解析 `*pgconn.PgError` 判断 `pgErr.Code == "23505"`，并用 `t.Cleanup` 确保无论测试通过还是 `Fatalf` 提前退出都能释放资源与清理测试数据：

```go internal/repository/order_repo_test.go
//go:build integration

package repository

import (
	"context"
	"errors"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestOrderIdempotencyUniqueViolation(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)

	const idemKey = "integ-case-7"
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(),
			`DELETE FROM orders WHERE idempotency_key = $1`, idemKey)
	})

	const insertSQL = `INSERT INTO orders(user_id, event_id, status, idempotency_key)
	                   VALUES ($1, 1, 'PENDING', $2)`

	if _, err := pool.Exec(ctx, insertSQL, 1, idemKey); err != nil {
		t.Fatalf("first insert failed: %v", err)
	}

	// 同用户同幂等键第二次插入，必须命中 PostgreSQL 唯一约束 23505
	_, err = pool.Exec(ctx, insertSQL, 1, idemKey)
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "23505" {
		t.Fatalf("want SQLSTATE 23505, got err=%v", err)
	}

	// 不同用户允许复用相同的 idempotency_key
	if _, err := pool.Exec(ctx, insertSQL, 2, idemKey); err != nil {
		t.Fatalf("different user should succeed: %v", err)
	}
}
```

对于 CI 或本地无共享测试库的场景，可以引入 **`testcontainers-go`**（如 `postgres.Run(ctx, "postgres:16-alpine", ...)`）在测试启动时自动拉起一个一次性的 PostgreSQL 容器并运行迁移，测试结束通过 `t.Cleanup(func() { _ = ctr.Terminate(ctx) })` 自动销毁，彻底做到每次运行都是干净隔离的环境。如果同一个测试库会被多个测试并发共用，则应为每个测试生成独立 `schema`、独立用户 ID 或唯一后缀键。

## 实验：识别约束错误

回到上面的 `psql` 会话，进行第二轮验证：在 `ROLLBACK TO retry;` 之后、最终 `ROLLBACK;` 之前，改用用户 `2` 沿用相同的 `'case-7'` 插入一条订单。新记录应当能够插入成功，因为表中的唯一约束范围是 `(user_id, idempotency_key)` 联合唯一。最终事务外查询确认没有 `'case-7'` 残留。此外你会注意到序列主键 `id` 出现空洞，这是 PostgreSQL 序列的设计特性：自增序列取值不会随写事务回滚而倒退。

## 独立练习

为什么第二次插入失败后必须先 `ROLLBACK TO retry` 才能继续查询？另外，在 Go 集成测试中，如果被测 `Repository` 方法自己从 `pgxpool.Pool` 另借了一条连接并直接提交了事务，测试外层包裹的一个大 `tx.Rollback()` 还能清理掉它写入的数据吗？

## 参考解答

PostgreSQL 规定事务内一旦发生报错，该事务就会进入 aborted 状态，只有回到 `SAVEPOINT` 或整体 `ROLLBACK` 才能恢复可用；计数结果应为 `1`。如果 Repository 从连接池另取连接并独立 `Commit`，外层的测试事务完全看不见也无法回滚那条已提交的记录，此时必须像上面 `t.Cleanup` 示例一样显式删除测试数据，或者为每个测试创建独立数据库/Schema 隔离清理。

## 验收清单

- [ ] 记录唯一冲突错误码，恢复保存点后查询计数。 <!-- id:integration-1 -->
- [ ] 换用户验证键的作用域，回滚后核实无残留。 <!-- id:integration-2 -->

## 官方参考

- [Testcontainers for Go · 官方文档](https://golang.testcontainers.org/)
- [PostgreSQL · 错误代码附录（23505）](https://www.postgresql.org/docs/current/errcodes-appendix.html)
- [pgx · pgconn 错误处理文档](https://pkg.go.dev/github.com/jackc/pgx/v5/pgconn)
