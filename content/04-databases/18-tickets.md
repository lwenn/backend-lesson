---
id: '2.5'
title: 用事务守住最后 10 张票
isMilestone: true
milestoneBadge: 实战 M2
summary: 接入 PostgreSQL 与 pgxpool 连接池，完成核心建表与高并发抢票下单事务，并用 k6 压测验证 0 超卖。
---

## 准备与目标

1. **数据库迁移**：执行 `migrations/001_init.sql` 创建 `users`、`events`、`orders` 三张核心表并插入初始库存为 10 的场次。
2. **核心接口**：实现 `GET /api/v1/events/:id`（查场次）与 `POST /api/v1/orders`（事务内校验库存 → 扣减库存 → 创建 PENDING 订单）。
3. **并发锁实战**：分别实现悲观锁（`SELECT ... FOR UPDATE`）与乐观锁（`WHERE version = $ver`）两个版本。

本节使用一套全新的 PostgreSQL 练习库。建模课的独立 `orders` 表采用另一套列和状态，不能直接混用。本例先固定一人一次只买一张，排除取消与补票。只有库存减少和订单插入都成功才允许提交。建议在写并发测试前先准备一条成功、一条售罄和一条重复提交的样本。

## 初始建表脚本（migrations/001_init.sql）

在表结构层内置非负库存约束（`CHECK`）、乐观锁 `version` 与幂等键唯一索引：

```sql migrations/001_init.sql
CREATE TABLE users (
    id            BIGSERIAL PRIMARY KEY,
    email         VARCHAR(255) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role          VARCHAR(32) NOT NULL DEFAULT 'USER',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE events (
    id              BIGSERIAL PRIMARY KEY,
    title           VARCHAR(255) NOT NULL,
    total_stock     INT NOT NULL CHECK (total_stock >= 0),
    available_stock INT NOT NULL CHECK (available_stock >= 0),
    price_cents     INT NOT NULL CHECK (price_cents >= 0),
    version         INT NOT NULL DEFAULT 1,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE orders (
    id              BIGSERIAL PRIMARY KEY,
    user_id         BIGINT NOT NULL REFERENCES users(id),
    event_id        BIGINT NOT NULL REFERENCES events(id),
    status          VARCHAR(32) NOT NULL DEFAULT 'PENDING',
    idempotency_key VARCHAR(64) NOT NULL,
    UNIQUE (user_id, idempotency_key),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_orders_user_created ON orders (user_id, created_at DESC);

-- 仅在全新的本地练习库初始化，测试用户没有可登录的密码
INSERT INTO users(email, password_hash)
SELECT 'load-' || n || '@example.invalid', 'disabled'
FROM generate_series(1, 100) AS n;

INSERT INTO events(title, total_stock, available_stock, price_cents)
VALUES ('Go Live', 10, 10, 9900);
```

这里每一行 `orders` 代表一位用户对某一个场次的一次单票预订。相同请求键在不同用户间可以复用，同一用户却只能有一条。外键保证关联对象存在，非负检查只能阻止余票变成负数。即便两条约束都通过，仍要核对余票与有效订单之和。

## 核心代码：悲观锁与乐观锁防超卖实现

使用 `pgxpool` 开启事务，分别提供**乐观锁（CAS）**与**悲观锁（`SELECT ... FOR UPDATE`）**两套实现，方便在相同压测下直接对比效果：

```go internal/repository/order_repo.go
package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrOutOfStock = errors.New("ticket sold out")
	ErrConflict   = errors.New("concurrent version conflict")
)

type OrderRepo struct{ pool *pgxpool.Pool }

// CreateOrderOptimistic 方案 A：乐观锁 CAS，高并发冲突时会返回 ErrConflict
func (r *OrderRepo) CreateOrderOptimistic(ctx context.Context, userID, eventID int64, idemKey string) (int64, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)

	var stock, version int
	if err := tx.QueryRow(ctx, "SELECT available_stock, version FROM events WHERE id = $1", eventID).Scan(&stock, &version); err != nil {
		return 0, err
	}
	if stock <= 0 {
		return 0, ErrOutOfStock
	}

	tag, err := tx.Exec(ctx,
		"UPDATE events SET available_stock = available_stock - 1, version = version + 1, updated_at = NOW() WHERE id = $1 AND version = $2 AND available_stock >= 1",
		eventID, version,
	)
	if err != nil {
		return 0, err
	}
	if tag.RowsAffected() == 0 {
		return 0, ErrConflict
	}

	var orderID int64
	err = tx.QueryRow(ctx,
		"INSERT INTO orders (user_id, event_id, status, idempotency_key) VALUES ($1, $2, 'PENDING', $3) RETURNING id",
		userID, eventID, idemKey,
	).Scan(&orderID)
	if err != nil {
		return 0, err
	}
	return orderID, tx.Commit(ctx)
}

// CreateOrderPessimistic 方案 B：悲观锁 FOR UPDATE，让并发事务在行锁上排队
func (r *OrderRepo) CreateOrderPessimistic(ctx context.Context, userID, eventID int64, idemKey string) (int64, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)

	var stock int
	if err := tx.QueryRow(ctx, "SELECT available_stock FROM events WHERE id = $1 FOR UPDATE", eventID).Scan(&stock); err != nil {
		return 0, err
	}
	if stock <= 0 {
		return 0, ErrOutOfStock
	}

	if _, err := tx.Exec(ctx,
		"UPDATE events SET available_stock = available_stock - 1, version = version + 1, updated_at = NOW() WHERE id = $1",
		eventID,
	); err != nil {
		return 0, err
	}

	var orderID int64
	err = tx.QueryRow(ctx,
		"INSERT INTO orders (user_id, event_id, status, idempotency_key) VALUES ($1, $2, 'PENDING', $3) RETURNING id",
		userID, eventID, idemKey,
	).Scan(&orderID)
	if err != nil {
		return 0, err
	}
	return orderID, tx.Commit(ctx)
}
```

对比两种锁在 100 并发抢 10 张票下的差异：

| 对比维度 | 乐观锁（`CreateOrderOptimistic`） | 悲观锁（`CreateOrderPessimistic`） |
| --- | --- | --- |
| 并发行为 | 100 个请求同时读到 `version=1`，每轮只有 1 个成功，其余撞上 `ErrConflict` | 事务在 `SELECT ... FOR UPDATE` 行锁上排队，前 10 个依次成交，第 11 个读到 `stock=0` 返回售罄 |
| 是否可能少卖 | 若不重试 `ErrConflict`，一轮并发可能只卖出几张票 | 只要队列中有余票就会依次卖出，不会因版本冲突少卖 |
| 适用场景 | 读多写少、冲突率低的常规商品修改 | 单行极高冲突秒杀（或用单条条件 `UPDATE ... WHERE available_stock >= 1`） |

无论采用哪种方案，若 `INSERT INTO orders` 遇到唯一索引冲突（同一用户重复提交同一 `idempotency_key`），都要先让 `defer tx.Rollback(ctx)` 回滚前面的库存扣减，再另起查询按 `(user_id, idempotency_key)` 查回已提交订单；只有 `tx.Commit` 返回成功后才能把新订单号返回给客户端。

## k6 100 并发抢票压测脚本

执行 `k6 run scripts/loadtest.js` 模拟 100 个并发用户同时抢购最后 10 张票：

```javascript scripts/loadtest.js
import http from 'k6/http';
import { check } from 'k6';

export const options = {
  scenarios: {
    flash_sale: { executor: 'per-vu-iterations', vus: 100, iterations: 1 },
  },
};

export default function () {
  const payload = JSON.stringify({ event_id: 1, user_id: __VU });
  const params = {
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `idem-${__VU}-${Date.now()}` },
  };
  const res = http.post('http://127.0.0.1:8080/api/v1/orders', payload, params);
  check(res, { 'valid status': (r) => [201, 409].includes(r.status) });
}
```

脚本每位虚拟用户只提交一次。先启动实现下单路由的数据库版本，不能直接对只提供健康检查的骨架运行。`201` 与 `409` 都可能符合预期，单看检查通过率无法判断是否卖出了票。另存每种业务错误的次数，压测结束后执行下一段核对查询。

## 用数据库校验业务结果

本轮只有一个场次，每单一张，禁止取消。只在本地未接入登录的版本用 `__VU` 模拟用户，接入鉴权后改为测试账号令牌。切到悲观锁与切到乐观锁各跑一轮压测，对比成交数与冲突次数：

```sql 验收查询 · PostgreSQL
SELECT e.id, e.total_stock, e.available_stock,
       count(o.id) AS reserved,
       e.total_stock = e.available_stock + count(o.id) AS balanced
FROM events e
LEFT JOIN orders o ON o.event_id = e.id AND o.status <> 'CANCELLED'
WHERE e.id = 1
GROUP BY e.id;
```

如果 `reserved` 为 8、`available_stock` 为 2 且 `balanced` 为 `true`，只能说明没有丢票或多记票。还要检查未成交的 92 次请求里有多少被当作版本冲突，后续有效请求能否买完余票。同一用户重复创建两单同时扣掉两张也能通过守恒检查，因此还需按请求键核对唯一性。

## 实验：在两个数据库会话中争抢最后一张票

1. 用临时场次，只放 1 张票。两个会话同时读到 1，分别尝试执行带余量条件的更新。
2. 第一个会话暂不提交，观察第二个会话等待。提交后查看第二次更新影响的行数。
3. 换用全新的测试数据跑 k6，分别切换乐观锁与悲观锁记录成功、售罄和版本冲突次数。用上面的查询核对账目。

## 验收清单

- [ ] 建表后有 100 个本地测试用户和 10 张票。 <!-- id:c2_5_1 -->
- [ ] 能复现行锁等待，解释 CAS 冲突与售罄的区别。 <!-- id:c2_5_2 -->
- [ ] 并发下订单数不超过 10，库存非负且总量守恒。有剩余时能用后续请求售完。 <!-- id:c2_5_3 -->

## 官方参考

- [PostgreSQL · 事务隔离级别](https://www.postgresql.org/docs/current/transaction-iso.html)
- [PostgreSQL · 显式锁定与行级锁](https://www.postgresql.org/docs/current/explicit-locking.html)
