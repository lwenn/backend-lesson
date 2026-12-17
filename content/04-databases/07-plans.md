---
id: plans
title: EXPLAIN 中的估算、循环与缓冲
summary: 一个节点显示 0.2ms，为什么整次查询却用了两秒？
---

## 读懂 loops、平均耗时与缓冲命中

新手看 `EXPLAIN ANALYZE` 最容易犯两个错误：把每个子节点的耗时直接相加（实际上父节点的 `actual time` 已经包含了子节点时间），以及忽略末尾的 `loops` 次数。

`EXPLAIN ANALYZE` 报告的 `actual time` 和 `rows` 都是**单次循环的平均值**，节点的真实累计耗时公式为：

`节点累计耗时 ≈ actual_time_end × loops`

观察下面这段典型的嵌套循环（Nested Loop）慢查询现场：当统计信息过期，优化器误以为外层只返回 2 行，于是为内层选了逐行索引查找；但运行时外层实际吐出了 10,000 行：

```text Nested Loop 放大内层耗时示例
Nested Loop  (cost=0.43..4820.50 rows=2 width=64) (actual time=0.250..2018.400 rows=10000 loops=1)
  Buffers: shared hit=39850 read=150
  ->  Seq Scan on orders o  (cost=0.00..450.00 rows=2 width=32) (actual time=0.020..12.500 rows=10000 loops=1)
        Filter: (status = 'PENDING')
  ->  Index Scan using idx_users_id on users u  (cost=0.43..2.10 rows=1 width=32) (actual time=0.195..0.200 rows=1 loops=10000)
        Index Cond: (id = o.user_id)
```

看内层 `Index Scan`：单次只要 `0.200 ms`，但 `loops=10000`，累计耗时 `0.200 ms × 10000 ≈ 2000 ms`（2 秒），与根节点总耗时 `2018.4 ms` 吻合。

同时区分 `Buffers` 中的两种计数（每单位对应 1 个 `8 KiB` 数据页）：

| 缓冲指标 | 含义 | 性能意义 |
| --- | --- | --- |
| `shared hit` | 在 PostgreSQL 共享缓冲区直接命中 | 纯内存读取，极快 |
| `shared read` | 未命中共享缓冲，向操作系统发起读请求 | 可能命中 OS Page Cache，也可能触发物理磁盘 I/O |
| `shared dirtied / written` | 本次查询修改并触发刷出的脏页数 | 常见于写查询或顺带刷写旧脏页 |

## 动手验证

无需业务表，在任意 PostgreSQL 会话中运行下面带 `BUFFERS` 的查询，练习辨认估计行数与过滤行数：

```sql 验证 Filter 过滤与估计对比
EXPLAIN (ANALYZE, BUFFERS)
SELECT x.id
FROM generate_series(1, 10000) AS x(id)
WHERE x.id < 10;
```

重点观察输出中的两行关键指标：

- `Function Scan on generate_series` 的估计行数与实际输出行数；
- `Rows Removed by Filter: 9991`——说明先生成了 10,000 行再丢弃 9,991 行，最终只返回 9 行。在真实订单表上，一旦 `estimated rows` 与 `actual rows` 差出 10 倍以上，就应优先检查表最近一次 `ANALYZE` 时间以及数据是否严重偏斜。

## 独立练习

1. 上面 `generate_series` 查询预期输出几行？`Rows Removed by Filter` 是多少？
2. 在真实订单表里，如果发现绝大多数用户只有 2 笔订单，但某黄牛账号有 50 万笔订单，导致同一条 SQL 偶尔选错计划，该如何排查？

## 参考解答

1. 预期输出 9 行（1 到 9），被 `Filter` 丢弃 9,991 行。
2. 先检查 `pg_stat_user_tables` 中最近一次 `last_autoanalyze`，再查看 `pg_stats` 里的 `most_common_vals`（常见值统计）；针对数据极度偏斜的热点列，可以调高 `ALTER TABLE ... ALTER COLUMN user_id SET STATISTICS 1000` 并重新 `ANALYZE`，帮助优化器为热门与冷门值分别做出正确成本估算。`EXPLAIN ANALYZE` 会真正执行语句，演练时务必只针对本地只读查询，写语句测试必须包在 `BEGIN ... ROLLBACK` 中。

## 官方参考

- [PostgreSQL · EXPLAIN 执行计划详解](https://www.postgresql.org/docs/current/using-explain.html)
- [PostgreSQL · 统计信息与代价估算](https://www.postgresql.org/docs/current/planner-stats.html)
