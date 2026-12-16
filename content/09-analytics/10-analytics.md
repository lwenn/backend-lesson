---
id: ch-lab
title: 统计出票量，排除重复事件
summary: 让同一张票被投递两次，观察直接求和会让销售额多出多少。
isMilestone: true
extra: true
---

## 构造一份能手算的样本

在[MergeTree 课](#read/ch)创建的空表执行一次。若已在稀疏索引实验中导入，请直接核对结果，避免重复插入。约定一单一张票、金额不变，重复事件字段完全相同。本练习统计出票额，未扣除退款。

```sql ClickHouse · 原始事件
INSERT INTO ticket_facts VALUES
('a',42,7,'2026-01-01 10:01:00','issued',9900),
('b',43,7,'2026-01-01 10:02:00','issued',8900),
('a',42,7,'2026-01-01 10:01:00','issued',9900),
('c',44,7,'2026-01-01 11:01:00','issued',9900);
SELECT count(), uniqExact(msg_id), sum(amount_cents)
FROM ticket_facts WHERE event_id=7;
```

先按 msg_id 将四行分组，再逐项核对重复行的金额、时间和订单编号是否完全一致。如果只是事件编号相同、金额却不同，需要先标为数据冲突。直接选一条或把所有金额相加都会掩盖问题。

## 先去重，再按小时聚合

直接求和得到 38,600 分。去重后，10 点应有 2 张共 18,800 分，11 点有 1 张共 9,900 分。如果相同事件存在版本变更，先按事件 ID 取确定版本。

```sql ClickHouse · 每小时出票量
SELECT toStartOfHour(ts) AS hour_utc, count() AS tickets,
       sum(amount_cents) AS gross_cents
FROM (
  SELECT DISTINCT msg_id, ts, amount_cents
  FROM ticket_facts
  WHERE event_id=7 AND kind='issued'
)
GROUP BY hour_utc ORDER BY hour_utc;
```

内层 DISTINCT 比较选出的整组字段。只在同一事件的字段完全相同这个前提下，它才与按事件号保留一条等价。外层再做小时分组。核对最终总额 28700 分与原始 38600 分的差值，应该恰好等于多投递的那一张 9900 分。

## 生成用于执行计划的独立样本

下面的数据使用 1000 至 1099 的场次编号，不影响场次 7 的对账结果。执行一次即可。下一段 EXPLAIN 可再把 event_id 改为 1007，观察不同的过滤范围。

```sql ClickHouse · 可选放大样本
INSERT INTO ticket_facts
SELECT concat('sample-',toString(number)),
       number + 1000, 1000 + number % 100,
       toDateTime('2026-01-01 10:00:00','UTC') + toIntervalSecond(number % 3600),
       'issued', 9900
FROM numbers(500000);
```

使用连续生成的编号对场次数取余，可以让数据均匀进入多个场次。这个样本便于观察裁剪效果，和真实开票时少数场次承接大部分请求的分布不同。还可选择一个高频场次单独增加数据，比较读取量变化。

## 观察索引跳过了哪些数据

四行几乎看不出差异。用 numbers() 批量生成跨场次样本后再试，去掉 event_id 条件，对比 Parts、Granules 与实际读取行数。再思考只按全站时间查报表时应如何排序。

```sql ClickHouse · 读取范围
EXPLAIN indexes = 1
SELECT sum(amount_cents) FROM ticket_facts
WHERE event_id=7 AND ts >= '2026-01-01 10:00:00'
                 AND ts <  '2026-01-01 11:00:00';
```

执行计划描述预计可以跳过的部分，实际耗时还受到缓存、并发和压缩影响。记录相同条件下的读取行数和字节数，确认性能变化来自扫描范围缩小，避免只根据第二次查询更快就认为索引起效。

## 容易忽略的细节

- 增量物化视图会处理新插入的数据块。即使源表稍后合并去重，已经累加进目标表的重复值也不会自动撤回。
- 例如同一出票事件分两批各到达一次，两批都会给汇总表加 1。源表合并后只查到一张票，汇总仍可能是 2。核对时按同一时间范围对比唯一事件数和汇总值，再判断是否需要重算受影响的分区。

## 验收清单

- [ ] 解释 4 条记录、3 个事件与 28,700 分出票额之间的关系。 <!-- id:cch-lab_1 -->
- [ ] 按 UTC 小时复算两个时间段，并与交易库同口径对账。 <!-- id:cch-lab_2 -->
- [ ] 保留两份不同过滤条件下的执行计划，能解释排序键的取舍。 <!-- id:cch-lab_3 -->

## 官方参考

- [ClickHouse · MergeTree](https://clickhouse.com/docs/reference/engines/table-engines/mergetree-family/mergetree)
- [ClickHouse · 去重](https://clickhouse.com/docs/concepts/features/operations/insert/deduplication)
- [EXPLAIN](https://clickhouse.com/docs/reference/statements/explain)
