---
id: idempotency
title: 幂等键与并发首请求
summary: 专注双并发首请求在数据库唯一约束上的行锁竞争，对比 READ COMMITTED 与 REPEATABLE READ 的并发读差异。
---

## 让数据库唯一约束裁决并发首请求

客户端按「先查有没有旧订单、没有再扣库存下单」的逻辑执行时，一旦用户的两次相同请求（例如双击下单或客户端超时自动重发）**同时**到达两台不同 API 实例，两个事务在开始时都查不到旧订单，极易出现并发重复执行甚至超卖。

本节专门演练**两个并发首次请求**如何在 PostgreSQL 唯一约束 `(uid, k)` 的行锁上分出胜负：先拿到行锁的事务获得唯一执行权，后到的事务阻塞等待直到前者提交或回滚，再依据结果重放或接管。

```text 双连接并发首请求时序图（READ COMMITTED）
  连接 A                               PostgreSQL (UNIQUE uid,k)              连接 B
    │── BEGIN; INSERT (7,'first') ────▶│ 插入成功，持有该行排他锁                │
    │                                  │◀── BEGIN; INSERT (7,'first') ────────┤
    │                                  │    [冲突检查发现未提交行，B 被阻塞等待！] │
    │── UPDATE SET order_id = 101 ────▶│                                       │
    │── COMMIT ───────────────────────▶│ 释放行锁                              │
    │                                  ├── ON CONFLICT DO NOTHING 返回 0 行 ──▶│
    │                                  │◀── SELECT ... WHERE uid=7 AND k=... ──┤
    │                                  ├── 在新语句快照中读到 order_id = 101 ─▶│
```

除了校验 `(uid, k)` 唯一键，还必须同时记录影响业务结果的请求参数（例如 `event_id` 场次）。如果有人拿同一把幂等键去请求完全不同的场次，属于键误用，必须明确报错拒绝而不能直接返回旧订单。

## 动手验证：单连接参数冲突校验

先在临时表里观察 `ON CONFLICT DO NOTHING` 的返回值，以及冲突后补查对比参数的逻辑：

```sql
CREATE TEMP TABLE requests (
  uid      BIGINT,
  k        TEXT,
  event_id BIGINT,
  PRIMARY KEY (uid, k)
);

-- 第一次插入成功，返回 1 行
INSERT INTO requests VALUES (7, 'r1', 42)
ON CONFLICT (uid, k) DO NOTHING RETURNING *;

-- 第二次换了场次 43 重试，冲突跳过返回 0 行；业务层需再 SELECT 核对 event_id
INSERT INTO requests VALUES (7, 'r1', 43)
ON CONFLICT (uid, k) DO NOTHING RETURNING *;

SELECT uid, k, event_id FROM requests WHERE uid = 7 AND k = 'r1';
```

第一次会返回一行，第二次 `ON CONFLICT DO NOTHING` 返回空集。随后执行 `SELECT` 发现原记录绑定的是场次 `42` 而非本次传入的 `43`，服务端就可以立刻返回 `409 Conflict` 提示幂等键冲突。

## 实验：两条连接同时争夺执行权

临时表只能在创建它的连接里访问，改用共享表 `request_demo` 在两个 `psql` 终端里复现并发首请求竞争。实验默认使用 PostgreSQL 的 **`READ COMMITTED`（读已提交）** 隔离级别：

```sql 初始化一次
CREATE TABLE request_demo (
  uid      BIGINT,
  k        TEXT,
  event_id BIGINT NOT NULL,
  order_id BIGINT,
  PRIMARY KEY (uid, k)
);
```

在终端 A 启动事务插入 `(7, 'first', 42, NULL)` 并先不要提交；紧接着在终端 B 执行同样的 `INSERT`，观察终端 B 立刻进入阻塞等待：

```sql 连接 A（执行后先暂停，暂不 COMMIT）
BEGIN;
INSERT INTO request_demo VALUES (7, 'first', 42, NULL)
ON CONFLICT (uid, k) DO NOTHING RETURNING *;
UPDATE request_demo SET order_id = 101 WHERE uid = 7 AND k = 'first';
```

```sql 连接 B（在 A 未提交前执行 INSERT，观察阻塞；待 A 提交后再执行 SELECT）
BEGIN;
INSERT INTO request_demo VALUES (7, 'first', 42, NULL)
ON CONFLICT (uid, k) DO NOTHING RETURNING *;

-- 待连接 A 执行 COMMIT 后，连接 B 解除阻塞并收到 0 行，随后执行查询找回结果：
SELECT uid, k, event_id, order_id
FROM request_demo
WHERE uid = 7 AND k = 'first';
COMMIT;
```

**为什么隔离级别在这里很关键？** 在 `READ COMMITTED` 下，每条 SQL 语句都会重新获取最新已提交快照，因此连接 B 解除阻塞后紧接着执行的 `SELECT` 能立刻看到连接 A 刚刚提交的 `order_id = 101`。如果你把连接 B 的隔离级别改成了 **`REPEATABLE READ`（可重复读）**，且连接 B 在 `INSERT` 之前先执行过一次 `SELECT`（拍下了不包含连接 A 记录的旧快照），那么等连接 A 提交后，连接 B 不仅 `INSERT` 会失败甚至触发 `could not serialize access due to concurrent update` 序列化错误，旧快照里的 `SELECT` 也根本看不见 `101`——此时必须捕获 `40001` 错误并整事务重试，或单独新开只读查询。

完成第一轮提交实验后，换一把新键（如 `'second'`）重复上述过程，但这次在终端 A 执行 `ROLLBACK;` 回滚。观察终端 B 解除阻塞后，`INSERT ... RETURNING *` 会成功返回新行，由连接 B 接手执行权。

## 独立练习

1. 第二次请求 `INSERT ... ON CONFLICT DO NOTHING` 返回 0 行时，能否省去 `SELECT` 直接告诉客户端「抢票成功」？
2. 为什么下单接口必须**先查/抢占幂等键**，再检查余票，而不是先查余票再插幂等键？

## 参考解答

1. 不能。返回 0 行只能说明 `(uid, k)` 已被占用，还必须 `SELECT` 查出原记录：一是要核对本次请求参数（如 `event_id`）是否一致防止误用；二是要取回原记录保存的真实结果（到底是成功订单 `101`、处理中，还是失败终态）。
2. 假设用户 `7` 的第一次请求买走了最后 1 张票（库存变为 0），但响应在网络中丢失。用户重发同键请求时库里余票已经是 `0`，如果先检查余票就会错误地返回「已售罄」，只有先核对幂等记录，才能正确重放出刚才已经买到的订单 `101`。

## 验收清单

- [ ] 会话 A 提交后，B 找回同一订单。 <!-- id:idempotency-1 -->
- [ ] 换新键让 A 回滚，验证 B 获取执行权并清理事务。 <!-- id:idempotency-2 -->

## 官方参考

- [PostgreSQL · INSERT ON CONFLICT 语句](https://www.postgresql.org/docs/current/sql-insert.html)
- [PostgreSQL · 事务隔离级别与并发行为](https://www.postgresql.org/docs/current/transaction-iso.html)
