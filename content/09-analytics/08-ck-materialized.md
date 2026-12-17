---
id: ck-materialized
title: 增量物化视图的输入边界
summary: 源表最终合并去重了，为什么日报里的销量还偏高？
extra: true
---

## 插入批次驱动

ClickHouse 的物化视图（Materialized View）不像传统数据库的定时快照视图，它本质上是一个**挂载在源表上的 INSERT 触发器**。每当有一批数据（Block）插入源表时，物化视图只对**当前刚写入的那一批新数据**执行 `SELECT` 聚合，并把产生的部分聚合结果追加写入目标表；源表后续的后台 Merge 去重、`ALTER UPDATE` 或 `DELETE` 都不会自动回溯撤回目标表里已经累加的记录。

```text 增量物化视图数据流与边界
  批次1: INSERT (e7) ──► 源表 (ReplacingMergeTree) ──► 触发 MV ──► 目标聚合表 (+1)
  批次2: INSERT (e7) ──► 源表 (ReplacingMergeTree) ──► 触发 MV ──► 目标聚合表 (+1)
                                │                                      │
                         后台异步 Merge                         目标表不会回撤！
                     源表里 e7 只剩 1 行                     累计结果仍是 2（偏高）
```

因此如果上游存在重复投递：

- 目标表采用 `SummingMergeTree` 做简单 `count()` / `sum()` 时，只要同一事件 `e7` 分两批先后写入源表，目标表就会收到两次 `+1`，就算源表随后合并去重了，日报销量依然偏高。
- 对于不可直接相加的指标（如独立购票人数 UV、平均客单价），如果每批先算出平均值再把平均值相加或再平均，会给样本数不同的批次赋予错误权重，必须改用 `AggregatingMergeTree` 配合 `-State` 与 `-Merge` 组合器保存中间聚合状态。

## 动手验证：SummingMergeTree 与 AggregatingMergeTree

下面在 `clickhouse-client` 中分别演示两种标准物化视图写法。先准备源事件表 `mv_source_events`，再用 `CREATE MATERIALIZED VIEW ... TO ...` 把汇总写入目标表。

第一组用 **`SummingMergeTree`** 统计每个场次每小时的总票数和总金额（仅当上游保证写入幂等或重复可容忍时适用）：

```sql ClickHouse · SummingMergeTree 增量汇总
CREATE TABLE IF NOT EXISTS mv_source_events (
  msg_id String,
  user_id UInt64,
  event_id UInt64,
  ts DateTime('UTC'),
  amount_cents UInt64
) ENGINE = ReplacingMergeTree
ORDER BY (event_id, ts, msg_id);

CREATE TABLE IF NOT EXISTS mv_hourly_sales (
  event_id UInt64,
  hour_utc DateTime('UTC'),
  tickets UInt64,
  gross_cents UInt64
) ENGINE = SummingMergeTree
ORDER BY (event_id, hour_utc);

CREATE MATERIALIZED VIEW IF NOT EXISTS mv_hourly_sales_view
TO mv_hourly_sales AS
SELECT
  event_id,
  toStartOfHour(ts) AS hour_utc,
  count() AS tickets,
  sum(amount_cents) AS gross_cents
FROM mv_source_events
GROUP BY event_id, hour_utc;
```

第二组用 **`AggregatingMergeTree` + `-State` / `-Merge`** 维护不可直接相加的精确去重购票人数（`uniqExactState`）与客单价均值（`avgState`）。物化视图写入二进制中间状态，查询时再用对应 `-Merge` 函数把多个部件的状态合并：

```sql ClickHouse · AggregatingMergeTree 与 -State/-Merge
CREATE TABLE IF NOT EXISTS mv_hourly_metrics (
  event_id UInt64,
  hour_utc DateTime('UTC'),
  uv_state AggregateFunction(uniqExact, UInt64),
  avg_price_state AggregateFunction(avg, UInt64)
) ENGINE = AggregatingMergeTree
ORDER BY (event_id, hour_utc);

CREATE MATERIALIZED VIEW IF NOT EXISTS mv_hourly_metrics_view
TO mv_hourly_metrics AS
SELECT
  event_id,
  toStartOfHour(ts) AS hour_utc,
  uniqExactState(user_id) AS uv_state,
  avgState(amount_cents) AS avg_price_state
FROM mv_source_events
GROUP BY event_id, hour_utc;

-- 插入两批测试数据（模拟 e7 重复投递，观察汇总差异）
INSERT INTO mv_source_events VALUES ('e7', 101, 7, '2026-05-01 10:05:00', 9900);
INSERT INTO mv_source_events VALUES ('e7', 101, 7, '2026-05-01 10:05:00', 9900);
INSERT INTO mv_source_events VALUES ('e8', 102, 7, '2026-05-01 10:12:00', 19900);

-- SummingMergeTree 查询仍需 SUM 合并未归并部分，tickets 会显示偏高的 3
SELECT event_id, hour_utc, sum(tickets) AS tickets, sum(gross_cents) AS gross
FROM mv_hourly_sales GROUP BY event_id, hour_utc;

-- AggregatingMergeTree 的 uniqExactMerge 只去重了 user_id，仍能得到正确的 2 位独立买家
SELECT event_id, hour_utc,
       uniqExactMerge(uv_state) AS exact_uv,
       avgMerge(avg_price_state) AS avg_price
FROM mv_hourly_metrics GROUP BY event_id, hour_utc;
```

运行后对比两条查询：虽然 `e7` 被写入了两次，但 `mv_hourly_sales` 中的 `tickets` 变成了 `3`（比实际 2 张票多 1），验证了物化视图不会随源表去重；而 `uniqExactMerge(uv_state)` 利用中间状态按用户 ID 去重依然准确给出 `2` 位买家（注意 `avgMerge` 因为输入了两遍 `e7` 的金额同样会受加权影响）。因此一旦无法在上游阻止同一业务事件多次到达，就不要直接用增量计数做财务结算，而应基于去重后的唯一明细表按分区重算或使用 `argMax`。

## 独立练习

如果需要在创建物化视图之前把历史表里已有的旧数据也纳入汇总，直接建视图能自动回填吗？回填历史与接入增量之间如何避免漏算或重算？

## 参考解答

不能。增量物化视图只捕获**创建之后**新插入的批次。工程上通常先创建物化视图并记录切分水位线（或停写短窗口），再针对历史数据按小时/按天分批回填到目标表（或先写入临时分区再 `REPLACE PARTITION`），并在重叠时段用源表精确统计与目标表结果做一次对账校验，确保没有遗漏也没有双倍累加。

## 官方参考

- [ClickHouse · 增量物化视图](https://clickhouse.com/docs/materialized-view/incremental-materialized-view)
- [ClickHouse · SummingMergeTree 引擎](https://clickhouse.com/docs/engines/table-engines/mergetree-family/summingmergetree)
- [ClickHouse · AggregatingMergeTree 与 -State/-Merge 组合器](https://clickhouse.com/docs/engines/table-engines/mergetree-family/aggregatingmergetree)
