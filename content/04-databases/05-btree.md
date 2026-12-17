---
id: btree
title: B+ 树、范围定位与随机读取
summary: 为什么按场次查一天订单，索引仍可能慢于全表扫描？
---

## 3 层 B+ 树结构与“回表”路径

PostgreSQL 默认的 `B-Tree`（工程中按其多路平衡且叶子有序链接的特征常称为 B+ 树）把索引键有序保存在叶子页中，内部页只存放用于二分路由的分隔键。当执行 `SELECT * FROM orders WHERE event_id = 7 AND created_at >= '2026-06-01'` 时，实际读取分为“定位索引”和“回表取行”两段成本：

```text 3 层 B+ 树索引定位与回表读取堆页示意图
Root 根页 (1 页)          [ event=7 | event=18 ]
                             /            \
Internal 内部页 (~25 页)  [(7,05-01)|(7,06-01)]   [...]
                              \
Leaf 叶子页 (~5000 页)    ... <-> [(7,06-01)->(p12,s3) | (7,06-01)->(p804,s1)] <-> ...
                                         │                     │
                                         ▼                     ▼
Heap 堆表数据页 (随机 I/O)         [ Heap Page 12 ]      [ Heap Page 804 ]
```

第一步沿根页、内部页到达第一个满足条件的叶子条目，再顺着叶子页之间的双向链表顺序往后扫描；第二步若查询需要索引里没有的列（如订单详情），就必须拿着叶子记录里的 `ctid` 跳转到堆表数据页读取整行。

## 为什么“树高 3 层”不等于“只读 3 页”

用一组具体数字估算就能破除常见误区。假设一张 `orders` 表有 100 万行，每个 8 KiB 索引页能装约 200 条索引项：

- 叶子层需要 `1,000,000 / 200 = 5,000` 个索引页；
- 上一层内部页扇出按 200 估算，只需 `5,000 / 200 = 25` 页，再往上就是 1 个根页——整棵树只有 3 层。
- 但如果一天的热点场次命中了 **10 万行**（占全表 10%）：光扫描叶子页就要读约 500 页；更致命的是，这 10 万条订单如果穿插在其他场次的写入中间，对应的 `ctid` 会分散在上万个不同的堆表页上，引发海量随机 I/O（同一数据页还可能被反复访问）。

因此，当命中比例超过一定阈值（通常 5%~15%，视缓存命中率与 `random_page_cost` 而定），PostgreSQL 优化器会放弃 `Index Scan`，转而使用 `Bitmap Index Scan`（先收集所有 `ctid` 按页号排序后再一次顺序读堆页），甚至直接走 `Seq Scan`（全表顺序扫描利用操作系统预读）。

## 动手验证

用临时表生成 20 万条数据，观察返回比例从小到大变化时执行计划的切换：

```sql 对比小范围 LIMIT 与大范围扫描的执行计划
CREATE TEMP TABLE demo_btree (id int, event_id int, payload text);
INSERT INTO demo_btree
SELECT i, (i % 10) + 1, repeat('x', 80)
FROM generate_series(1, 200000) AS i;
CREATE INDEX idx_demo_btree_event ON demo_btree (event_id, id);
ANALYZE demo_btree;

-- 1. 取前 20 条：Index Scan 命中即停
EXPLAIN ANALYZE SELECT * FROM demo_btree WHERE event_id = 3 ORDER BY id DESC LIMIT 20;
-- 2. 取某一类全部 10% 数据（2 万行）：常切换为 Bitmap Heap Scan 或 Seq Scan
EXPLAIN ANALYZE SELECT * FROM demo_btree WHERE event_id = 3;
```

重点对比两个计划的根节点操作类型以及 `Buffers` 统计：小范围 `LIMIT` 往往只需读 3~20 个页面即可提前终止，而全量取回 10% 数据时，位图扫描或顺序扫描的总缓冲读取量反而远低于逐条随机回表。

## 独立练习

同样是查询某场次订单，为什么“只取最新 20 条”极易从有序索引获益，而“导出全年全部订单”往往走顺序扫描更快？

## 参考解答

`LIMIT 20` 配合有序索引只需要沿叶子读取前 20 个条目并最多回表 20 次即可提前结束；导出全年大量数据时命中率高、回表随机 I/O 成本超过全表顺序预读，优化器因此会选择 `Bitmap Heap Scan` 或 `Seq Scan`。排查慢查询时不要唯“是否走索引”论，而要对比实际读取的 `Buffers` 页数和总耗时。

## 官方参考

- [PostgreSQL · B-Tree 索引内部原理](https://www.postgresql.org/docs/current/btree.html)
- [PostgreSQL · 索引类型与适用场景](https://www.postgresql.org/docs/current/indexes-types.html)
