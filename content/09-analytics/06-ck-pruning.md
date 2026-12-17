---
id: ck-pruning
title: 稀疏索引与读取放大
summary: ClickHouse 返回一行结果，为何仍读取数百万行？
extra: true
---

## 按粒度跳过与二分裁剪

与关系型数据库为每一行建 B+ 树索引不同，ClickHouse 的 `primary.idx` 是**稀疏主索引**：默认每 `index_granularity = 8192` 行才记录一条边界索引项（Mark）。查询时先在 `primary.idx` 上做二分查找，定位可能命中的 Granule（粒度块）编号区间，再通过 `.mrk2` 跳到 `.bin` 文件的对应字节偏移读取并解压，最后再按条件逐行过滤。

```text 稀疏索引二分裁剪过程（index_granularity = 8192）
primary.idx (排序键边界)          数据部件 Data Part (.bin)
┌──────────────────────────┐
│ Granule 0: event_id=1000 │ ──► [ 行 0     .. 8191   ]  ✗ 二分排除
│ Granule 1: event_id=1001 │ ──► [ 行 8192  .. 16383  ]  ✗ 二分排除
│ Granule 2: event_id=1007 │ ──► [ 行 16384 .. 24575  ]  ✓ 选中并读取整块 8192 行
│ Granule 3: event_id=1008 │ ──► [ 行 24576 .. 32767  ]  ✓ 边界可能跨越，一并检查
│ ...                      │
└──────────────────────────┘
注：当 WHERE 只过滤非前缀列 order_id=42 时，每个场次里都可能出现该值，所有 Granule 都无法排除！
```

正因读取单位是整个 Granule，就算最终 `WHERE` 只匹配到 1 行，只要那 1 行所在块被选中，ClickHouse 也至少需要读取并解压整整 8192 行（甚至多块）。而如果过滤条件没有命中排序键的最左前缀（比如建表 `ORDER BY (event_id, ts, order_id)`，查询却只传了 `order_id`），稀疏索引就几乎失去裁剪能力，导致扫描全部 Granules 的严重读取放大。

## 动手验证：自包含建表造数与 EXPLAIN 对照

在 `clickhouse-client` 内执行下面这组自包含语句：它会创建一张专用于索引裁剪实验的表 `ck_pruning_demo`（不与实战课的 `ticket_facts` 冲突），并利用系统函数 `numbers(500000)` 一次性生成 50 万行分布于 100 个场次（`event_id` 为 `1000` 至 `1099`）的样本，保证包含足够多的 8192 行粒度块。

```sql ClickHouse · 稀疏索引自包含实验
CREATE TABLE IF NOT EXISTS ck_pruning_demo (
  order_id UInt64,
  event_id UInt64,
  ts DateTime('UTC'),
  amount_cents UInt32
) ENGINE = MergeTree
PARTITION BY toYYYYMM(ts)
ORDER BY (event_id, ts, order_id)
SETTINGS index_granularity = 8192;

TRUNCATE TABLE ck_pruning_demo;

INSERT INTO ck_pruning_demo
SELECT
  number + 1,
  1000 + number % 100,
  toDateTime('2026-01-01 10:00:00', 'UTC') + toIntervalSecond(number % 3600),
  9900
FROM numbers(500000);

EXPLAIN indexes = 1 SELECT count() FROM ck_pruning_demo WHERE event_id = 1007;
EXPLAIN indexes = 1 SELECT count() FROM ck_pruning_demo WHERE order_id = 42;
```

重点对比两份计划输出中 `PrimaryKey` 阶段的 `Parts` 和 `Granules` 数值：

- 第一条查询以排序键第一列 `event_id = 1007` 过滤，50 万行大约有 62 个 Granule（`500000 / 8192`），计划通常只会选中其中极少数连续 Granule（例如 `Granules: 1/62` 或 `2/62`）。
- 第二条查询只按排序键第三列 `order_id = 42` 过滤，因为 `1000..1099` 每个场次内部都有自己的 `order_id` 区间，ClickHouse 无法排除任何场次，计划会显示几乎全部 Granule 被选中（例如 `Granules: 62/62`）。

随后可再执行一遍真实 SQL（如 `SELECT count() FROM ck_pruning_demo WHERE order_id = 42;`），通过客户端回显的 `Processed ... rows` 与耗时印证计划里的扫描规模。

## 独立练习

比较上面两次 `EXPLAIN indexes = 1` 选中的 `Parts` 与 `Granules` 占比。如果只插入 100 条测试数据（总共不到 1 个 Granule），能否以此验证排序键设计有效？

## 参考解答

不能。当总行数小于 `index_granularity`（8192）时，全表只有一个 Granule，无论怎么写 `WHERE` 条件都只能选中 `1/1`，看不出裁剪差距。验证索引设计必须构造跨越数十个以上 Granule 的代表性数据，在相同返回比例下对比 `EXPLAIN indexes=1` 的 `Granules` 比率与实际 `read_rows` / `read_bytes`。如果业务经常需要按 `order_id` 点查单笔订单，应回到交易库 PostgreSQL 按主键查询，而不是勉强让 ClickHouse 承担 OLTP 点查。

## 官方参考

- [ClickHouse · 稀疏主索引与数据裁剪](https://clickhouse.com/docs/optimize/sparse-primary-indexes)
- [ClickHouse · EXPLAIN 索引分析](https://clickhouse.com/docs/reference/statements/explain)
