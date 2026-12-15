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

## 核心代码：PostgreSQL 事务与乐观锁防超卖

使用 `pgxpool` 开启事务，利用原子 CAS 更新防止高并发超卖：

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
```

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

## 用数据库校验业务结果

本轮只有一个场次，每单一张，禁止取消。只在本地未接入登录的版本用 __VU 模拟用户，接入鉴权后改为测试账号令牌。CAS 遇到版本冲突会少卖，需有限重试或改用单条条件更新。先区分冲突和售罄，再检查守恒式。

```sql 验收查询 · PostgreSQL
SELECT e.id, e.total_stock, e.available_stock,
       count(o.id) AS reserved,
       e.total_stock = e.available_stock + count(o.id) AS balanced
FROM events e
LEFT JOIN orders o ON o.event_id = e.id AND o.status <> 'CANCELLED'
WHERE e.id = 1
GROUP BY e.id;
```

## 实验：在两个数据库会话中争抢最后一张票

1. 用临时场次，只放 1 张票。两个会话同时读到 1，分别尝试执行带余量条件的更新。
2. 第一个会话暂不提交，观察第二个会话等待。提交后查看第二次更新影响的行数。
3. 换用全新的测试数据跑 k6，记录成功、售罄和版本冲突。用上面的查询核对账目。

## 验收清单

- [ ] 建表后有 100 个本地测试用户和 10 张票。 <!-- id:c2_5_1 -->
- [ ] 能复现行锁等待，解释 CAS 冲突与售罄的区别。 <!-- id:c2_5_2 -->
- [ ] 并发下订单数不超过 10，库存非负且总量守恒。有剩余时能用后续请求售完。 <!-- id:c2_5_3 -->

## 官方参考

- [PostgreSQL · 事务隔离](https://www.postgresql.org/docs/current/transaction-iso.html)
