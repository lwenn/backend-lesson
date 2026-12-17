---
id: '2.2'
title: 索引原理与慢 SQL 优化
summary: 理解 B+ 树底层结构、联合索引最左前缀原则、覆盖索引，学会用 EXPLAIN ANALYZE 定位慢查询。
---

## 联合索引与最左前缀原则

单列索引往往顾此失彼：按 `user_id` 建索引还要把一个用户的上千笔订单全拉出来再排序；只按 `created_at` 建索引又会混杂所有用户的数据。给 `(user_id, created_at DESC)` 建联合 B-tree 索引时，叶子节点严格先按 `user_id` 升序排列，同一用户内部再按 `created_at` 降序排列：

```text 联合索引 (user_id, created_at DESC) 叶子节点排序示意
+-------------------------------------------------------------------------+
| (7, 18:00) | (7, 14:00) | (7, 09:00) || (8, 20:00) | (8, 11:00) | ...   |
+-------------------------------------------------------------------------+
  |<------- user_id=7 全局有序区间 ------>|  |<---- user_id=8 有序区间 --->|
```

展开叶子键顺序就能看清“最左前缀原则”的物理本质：

- 查询 `WHERE user_id = 7 ORDER BY created_at DESC LIMIT 20`：直接定位到 `(7, 18:00)` 所在叶子页，顺着读取前 20 条即完成，无需额外内存排序（`Sort`）。
- 只查 `WHERE created_at >= '2026-06-01'`（跳过最左列 `user_id`）：满足条件的时间分散在用户 7、用户 8、用户 9 等各自区间内部，全局并不连续，因此通常无法走该索引的范围定位（少量高区分度场景下优化器最多评估代价更高的 Index Skip Scan / 全索引扫描）。

## 覆盖索引与看懂 EXPLAIN (ANALYZE, BUFFERS)

即使走了索引，如果 `SELECT` 需要的列不在索引里，依然要回表读取堆页。通过 `INCLUDE` 把高频查询列附带存进索引叶子节点（仅存储不参与排序），就能实现零回表的 `Index Only Scan`。在[数据建模课](#read/2.1)的练习表（或用 10 万行测试数据的独立练习库）上创建覆盖索引并观察执行计划：

```sql sql/explain_demo.sql
-- 1. 创建覆盖索引：查询 user_id 的订单状态和金额时免回表
CREATE INDEX idx_orders_user_cover
ON orders (user_id, created_at DESC) INCLUDE (status, total_cents);
ANALYZE orders;

-- 2. 采集真实执行耗时与缓冲页读取（注意：ANALYZE 会真实执行语句）
EXPLAIN (ANALYZE, BUFFERS)
SELECT status, total_cents
FROM orders
WHERE user_id = 10086
ORDER BY created_at DESC
LIMIT 20;
```

一段典型的输出及逐行解读如下：

```text 典型 EXPLAIN (ANALYZE, BUFFERS) 输出逐行解读
Limit  (cost=0.42..14.85 rows=20 width=10) (actual time=0.038..0.052 rows=20 loops=1)
  Buffers: shared hit=4
  ->  Index Only Scan using idx_orders_user_cover on orders
        (cost=0.42..145.10 rows=200 width=10) (actual time=0.036..0.048 rows=20 loops=1)
        Index Cond: (user_id = 10086)
        Heap Fetches: 0                 -- 可见性映射(VM)确认页内全员可见，0 次回表！
        Buffers: shared hit=4           -- 共命中 4 个 8KiB 共享缓冲页（根/内部/叶子）
Planning Time: 0.145 ms
Execution Time: 0.081 ms
```

特别留意 `Heap Fetches`：PostgreSQL 索引里不保存事务可见性信息（`xmin`/`xmax`），必须依靠堆表的可见性映射（Visibility Map）判断整页是否对所有事务可见。刚被大批量更新过、尚未 `VACUUM` 的表，即使命中 `Index Only Scan`，`Heap Fetches` 依然可能大于 0，从而退化出额外回表。

## 容易忽略的细节与练习

- **索引失效常见诱因**：在索引列上套函数（如 `EXTRACT(YEAR FROM created_at) = 2026`）、隐式类型转换（字符列传整数参数）或前导模糊匹配（`LIKE '%abc'`）都会破坏 B-tree 的有序定位。应把函数改写为闭开区间范围条件：`created_at >= '2026-01-01' AND created_at < '2027-01-01'`。
- **避免 N+1 放大延迟**：即便单条索引查询只需 `0.08ms`，若先查 100 笔订单再循环查 100 次用户信息，网络往返和规划开销也会把总延迟放大百倍，应改用 `JOIN` 或 `IN` 批量加载。
- **自检练习**：在自己的测试表上先删掉 `INCLUDE (status, total_cents)` 再跑一次 `EXPLAIN (ANALYZE, BUFFERS)`，对比 `Index Scan` 与 `Index Only Scan` 之间 `Buffers: shared hit` 数量的变化。

## 官方参考

- [PostgreSQL · 覆盖索引与 Index-Only Scan](https://www.postgresql.org/docs/current/indexes-index-only-scans.html)
- [PostgreSQL · 多列联合索引](https://www.postgresql.org/docs/current/indexes-multicol.html)
