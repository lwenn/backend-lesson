---
id: composite
title: 联合索引的列顺序
summary: 每个用户最近的待出票订单应该用哪几个索引列？
---

## 等值列在前、范围/排序列在后

设计联合索引时，有一条黄金法则：**等值匹配列放前面，范围过滤或排序列放后面**；如果某些条件是固定常量（如只查待支付/待出票订单），还可以用**部分索引（Partial Index）**把这列直接从索引键里移到 `WHERE` 谓词中。

假设一个用户只有 3 笔订单：两笔 `PENDING` 创建于 `10:00` 和 `08:00`，一笔 `ISSUED` 创建于 `09:00`。对比两种索引键排列在叶子节点上的顺序：

```text 两种联合索引列顺序对比
方案 A: (user_id, status, created_at DESC)
  (7, 'ISSUED', 09:00) | (7, 'PENDING', 10:00) | (7, 'PENDING', 08:00)
  ├─ 查 user_id=7 AND status='PENDING' ORDER BY created_at DESC -> 连续且有序！
  └─ 查 user_id=7 ORDER BY created_at DESC (不限状态)           -> 时间跨组乱序，被迫 Sort！

方案 B: 部分索引 (user_id, created_at DESC, id DESC) WHERE status = 'PENDING'
  索引只收录待处理订单: (7, 10:00, id=12) | (7, 08:00, id=5)
  └─ 当历史订单 99% 已出票时，索引体积缩小近百倍，且天然有序无需 Sort！
```

加入 `id DESC` 作为次级排序键，是为了防止同一毫秒内生成多笔订单时翻页顺序不稳定。

## 动手验证：自包含临时表对比

下面脚本完全自包含，直接在任意 PostgreSQL 练习库创建 `CREATE TEMP TABLE` 并生成 5 万行样本数据（98% 为已出票，2% 为待出票），无需提前运行[M2 抢票实战](#read/2.5)建表；同样的索引写法可直接迁移到实战中的 `orders` 表。

```sql 自包含临时表 · 验证部分索引消除排序与全表扫描
CREATE TEMP TABLE demo_orders (
    id         BIGINT PRIMARY KEY,
    user_id    BIGINT NOT NULL,
    status     TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
);

INSERT INTO demo_orders (id, user_id, status, created_at)
SELECT i,
       (i % 500) + 1,
       CASE WHEN i % 50 = 0 THEN 'PENDING' ELSE 'ISSUED' END,
       NOW() - (i || ' seconds')::interval
FROM generate_series(1, 50000) AS i;

ANALYZE demo_orders;

-- 1. 建索引前基线：通常触发 Seq Scan + Sort
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, created_at
FROM demo_orders
WHERE user_id = 7 AND status = 'PENDING'
ORDER BY created_at DESC, id DESC
LIMIT 20;

-- 2. 创建部分覆盖索引（仅索引少量 PENDING 行）
CREATE INDEX idx_demo_pending_feed
ON demo_orders (user_id, created_at DESC, id DESC)
WHERE status = 'PENDING';
ANALYZE demo_orders;

-- 3. 建索引后复测：观察 Sort 节点消失与 Buffers 骤降
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, created_at
FROM demo_orders
WHERE user_id = 7 AND status = 'PENDING'
ORDER BY created_at DESC, id DESC
LIMIT 20;
```

对比两次 `EXPLAIN` 输出：建索引前需要读取整张临时表并在内存排序（`Buffers` 上百页）；建部分索引后变成 `Index Only Scan`，只需几页缓冲即可返回，且完全没有 `Sort` 节点。注意每当订单从 `PENDING` 变成 `ISSUED`，PostgreSQL 都会把它从该部分索引中移除，用极小的索引体积换取查询性能。

## 独立练习

1. 如果历史已出票订单占 99%，为什么上述部分索引特别小？
2. 如果业务代码中把 SQL 写成 `WHERE user_id = $1 AND status = $2`（即把 `'PENDING'` 也改成了绑定参数 `$2`），部分索引还能稳定命中吗？

## 参考解答

1. 部分索引只记录满足 `WHERE status = 'PENDING'` 的约 1% 行，体积与内存占用都只有全表索引的百分之一，极易常驻内存。
2. 未必能命中。通用预编译计划（Generic Plan）在规划阶段无法确定 `$2` 运行时是否一定等于 `'PENDING'`，可能会放弃使用该部分索引。若想稳定命中部分索引，应在 SQL 中显式写出常量谓词 `WHERE status = 'PENDING'`，同时另备一条覆盖历史全量查询的索引。

## 官方参考

- [PostgreSQL · 部分索引](https://www.postgresql.org/docs/current/indexes-partial.html)
- [PostgreSQL · 索引与 ORDER BY 排序优化](https://www.postgresql.org/docs/current/indexes-ordering.html)
