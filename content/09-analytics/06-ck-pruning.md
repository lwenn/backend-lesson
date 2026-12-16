---
id: ck-pruning
title: 稀疏索引与读取放大
summary: ClickHouse 返回一行结果，为何仍读取数百万行？
extra: true
---

## 按粒度跳过

排序键决定同一数据部件内记录的邻近关系。稀疏索引记录粒度边界，筛选前缀连续时可跳过大量区间。只过滤排序键后部时，命中的块可能散布在所有场次。

假设每个读取粒度有 8192 行，索引只保存一组边界信息。查找一个精确值时，可以先排除不可能命中的区间，随后仍要读取候选区间里的相关列，再按行过滤。只返回一行也可能处理数千行。实际粒度还受数据宽度和表配置影响。

## 动手验证

```sql
EXPLAIN indexes=1 SELECT count() FROM ticket_facts WHERE event_id=42;
EXPLAIN indexes=1 SELECT count() FROM ticket_facts WHERE order_id=42;
```

先完成[统计课](#read/ch-lab)前两步小样本核对，再导入其中的大批量练习数据，再做对照。观察每份计划中的 Parts 和 Granules，比较选中数与总数。执行后可把 42 换成已有的场次 1007 再比较，避免把根本没有该场次与只读取少量数据混在一起。event_id 位于排序键开头，能够快速缩小范围。只给 order_id 时，同一编号理论上可能落在许多不同场次中，通常较难排除大片数据。

## 独立练习

比较两次计划中选中的 Parts 和 Granules。小样本只有一个粒度时能否判断索引无效？

## 参考解答

不能。扩大到多个粒度，用相同数据分布和相同返回比例比较 read_rows 与 read_bytes。若主要按订单号找单条交易，优先回交易库按主键查询。

## 官方参考

- [clickhouse.com](https://clickhouse.com/docs/optimize/sparse-primary-indexes)
