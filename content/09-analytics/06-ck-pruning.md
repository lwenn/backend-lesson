---
id: ck-pruning
title: 稀疏索引与读取放大
summary: ClickHouse 返回一行结果，为何仍读取数百万行？
extra: true
---

## 按粒度跳过

排序键决定同一数据部件内记录的邻近关系。稀疏索引记录粒度边界，筛选前缀连续时可跳过大量区间。只过滤排序键后部时，命中的块可能散布在所有场次。

## 动手验证

```sql
EXPLAIN indexes=1 SELECT count() FROM ticket_facts WHERE event_id=42;
EXPLAIN indexes=1 SELECT count() FROM ticket_facts WHERE order_id=42;
```

## 独立练习

比较两次计划中选中的 Parts 和 Granules。小样本只有一个粒度时能否判断索引无效？

## 参考解答

不能。扩大到多个粒度，用相同数据分布和相同返回比例比较 read_rows 与 read_bytes。若主要按订单号找单条交易，优先回交易库按主键查询。

## 官方参考

- [clickhouse.com](https://clickhouse.com/docs/optimize/sparse-primary-indexes)
