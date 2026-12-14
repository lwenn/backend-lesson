---
id: '2.2'
title: 索引原理与慢 SQL 优化
summary: 理解 B+ 树底层结构、联合索引最左前缀原则、覆盖索引，学会用 EXPLAIN ANALYZE 定位慢查询与 N+1 问题。
---

## B+ 树结构与最左前缀原则

联合 B-tree 索引 `(user_id, created_at)` 先按用户、再按时间排序。按用户等值过滤并按时间取最近 20 条通常很合适。只有时间条件时，计划取决于数据分布、版本和成本估计。观察执行计划中真正扫描的范围。

## 读懂 EXPLAIN ANALYZE 与覆盖索引

在上一节的练习表填入多批数据，执行 ANALYZE。比较估计与实际行数、排序、Buffers 与 Heap Fetches。覆盖查询列让 Index Only Scan 成为可能，PostgreSQL 仍可能为可见性检查访问堆表。EXPLAIN ANALYZE 会实际执行语句。

```sql sql/explain_demo.sql
-- 1. 创建覆盖索引：查询 user_id 的订单状态和金额时有机会减少回表
CREATE INDEX idx_orders_user_cover 
ON orders (user_id, created_at DESC) INCLUDE (status, total_cents);

-- 2. 分析真实执行计划
EXPLAIN (ANALYZE, BUFFERS)
SELECT status, total_cents 
FROM orders 
WHERE user_id = 10086 
ORDER BY created_at DESC 
LIMIT 20;
```

## 容易忽略的细节

- 函数、类型转换或前导通配符可能改变执行计划。例如对时间列调用 EXTRACT 时，比较改成时间范围后索引的使用情况。
- 先查 100 条订单，再逐条查用户会产生 N+1 次查询。考虑 JOIN 或批量按用户 ID 查询后再组装。

## 官方参考

- [PostgreSQL · 覆盖索引](https://www.postgresql.org/docs/current/indexes-index-only-scans.html)
