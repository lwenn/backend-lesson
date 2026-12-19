---
id: ch-lab
title: 统计出票量，排除重复事件
summary: 让同一张票被投递两次，观察直接求和会让销售额多出多少。
isMilestone: true
milestoneBadge: 选修实战
extra: true
---

## 构造一份能手算的样本

在 [MergeTree 课](#read/ch) 创建的空表 `ticket_facts` 上执行以下插入（若此前写入过测试数据，先执行 `TRUNCATE TABLE ticket_facts` 清空后再导入）。本练习约定一单一张票、金额不变，重复投递的事件字段完全相同，且暂不扣除退款。

```sql ClickHouse · 原始事件
INSERT INTO ticket_facts VALUES
('a',42,7,'2026-01-01 10:01:00','issued',9900),
('b',43,7,'2026-01-01 10:02:00','issued',8900),
('a',42,7,'2026-01-01 10:01:00','issued',9900),
('c',44,7,'2026-01-01 11:01:00','issued',9900);

SELECT count(), uniqExact(msg_id), sum(amount_cents)
FROM ticket_facts WHERE event_id=7;
```

直接求和会得到 4 行、`38600` 分；实际上 `msg_id='a'` 被重复投递了两次，真实独立事件只有 3 个。先按 `msg_id` 分组核对重复行的金额、时间和订单号是否完全一致。如果出现编号相同但金额冲突的数据，必须先标记告警排查，不能直接盲目合并。

## 先去重，再按小时聚合

去重后，10 点应有 2 张共 `18800` 分，11 点有 1 张共 `9900` 分，合计 `28700` 分。当重复事件字段完全相同时，内层可用 `DISTINCT`；但真实业务往往会伴随状态变更（例如订单从 `issued` 改为 `refunded` 或金额订正），这时应按版本号取最新状态——即使用 `argMax(..., version) GROUP BY msg_id`：

```sql ClickHouse · 每小时出票量（含版本去重对比）
-- 方式 1：重复字段完全一致时，可用内层 DISTINCT 去重后按小时聚合
SELECT toStartOfHour(ts) AS hour_utc,
       count() AS tickets,
       sum(amount_cents) AS gross_cents
FROM (
  SELECT DISTINCT msg_id, ts, amount_cents
  FROM ticket_facts
  WHERE event_id = 7 AND kind = 'issued'
)
GROUP BY hour_utc
ORDER BY hour_utc;

-- 方式 2：存在状态更新或金额修订时，按版本/时间戳用 argMax 取每条 msg_id 最新版本
SELECT toStartOfHour(latest_ts) AS hour_utc,
       countIf(latest_kind = 'issued') AS issued_tickets,
       sumIf(latest_amount, latest_kind = 'issued') AS gross_cents
FROM (
  SELECT
    msg_id,
    argMax(ts, ver) AS latest_ts,
    argMax(kind, ver) AS latest_kind,
    argMax(amount_cents, ver) AS latest_amount
  FROM (
    SELECT 'a' AS msg_id, toDateTime('2026-01-01 10:01:00','UTC') AS ts, 'issued' AS kind, 9900 AS amount_cents, 1 AS ver
    UNION ALL
    SELECT 'a', toDateTime('2026-01-01 10:01:00','UTC'), 'refunded', 0, 2
    UNION ALL
    SELECT 'b', toDateTime('2026-01-01 10:02:00','UTC'), 'issued', 8900, 1
  )
  GROUP BY msg_id
)
GROUP BY hour_utc
ORDER BY hour_utc;
```

核对方式 1 的最终总额 `28700` 分与原始直接求和 `38600` 分的差值，恰好等于多投递的那张 `9900` 分。方式 2 则演示了当同一 `msg_id` 的版本号从 `1` 升级为 `2`（退票）时，`argMax(..., ver)` 会准确选中 `ver=2` 的状态并把该笔从有效出票中剔除。

## 生成用于执行计划的独立样本

下面的数据使用 `1000` 至 `1099` 的场次编号，不会污染场次 `7` 的对账结果，执行一次即可。随后的 `EXPLAIN` 可以再把过滤条件改成 `event_id = 1007` 对照观察扫描范围。

```sql ClickHouse · 放大样本（不影响场次 7）
INSERT INTO ticket_facts
SELECT concat('sample-', toString(number)),
       number + 1000,
       1000 + number % 100,
       toDateTime('2026-01-01 10:00:00', 'UTC') + toIntervalSecond(number % 3600),
       'issued',
       9900
FROM numbers(500000);
```

使用连续编号对场次数取余，能让 50 万条记录均匀进入 100 个场次。实际开票通常头部热门场次占绝大多数流量，可以试着为某一个热门场次单独再追加一批数据，比较前后读取行数变化。

## 观察索引跳过了哪些数据

用 `numbers(500000)` 扩大样本后，分别带着排序键首列 `event_id` 和去掉 `event_id`（例如只按 `order_id` 或全站时间范围查询）执行 `EXPLAIN indexes = 1`，对比选中 `Parts`、`Granules` 与实际读取行数。

```sql ClickHouse · 读取范围对比
EXPLAIN indexes = 1
SELECT sum(amount_cents) FROM ticket_facts
WHERE event_id = 1007
  AND ts >= '2026-01-01 10:00:00'
  AND ts <  '2026-01-01 11:00:00';

EXPLAIN indexes = 1
SELECT sum(amount_cents) FROM ticket_facts
WHERE ts >= '2026-01-01 10:00:00'
  AND ts <  '2026-01-01 10:05:00';
```

执行计划描述预计能跳过的块数，真实耗时还会受缓存、并发与压缩率影响。记录相同条件下的 `read_rows` 和 `read_bytes`，确认提速真正源于扫描范围缩小，并思考：如果看板主要按全站时间查询，排序键应如何调整。

## 容易忽略的细节

- 增量物化视图只处理新插入的数据块。即使源表稍后合并去重，已经累加进目标表的重复值也不会自动撤回。
- 例如同一出票事件分两批各到达一次，两批都会给汇总表加 1；源表合并后只查到一张票，汇总仍可能是 2。核对时按同一时间范围对比唯一事件数和汇总值，再判断是否需要重算受影响的分区。

## 验收清单

- [ ] 解释 4 条记录、3 个事件与 28,700 分出票额之间的关系。 <!-- id:cch-lab_1 -->
- [ ] 按 UTC 小时复算两个时间段，并与交易库同口径对账。 <!-- id:cch-lab_2 -->
- [ ] 保留两份不同过滤条件下的执行计划，能解释排序键的取舍。 <!-- id:cch-lab_3 -->

## 官方参考

- [ClickHouse · MergeTree 表引擎](https://clickhouse.com/docs/reference/engines/table-engines/mergetree-family/mergetree)
- [ClickHouse · 写入去重与幂等](https://clickhouse.com/docs/concepts/features/operations/insert/deduplication)
- [ClickHouse · EXPLAIN 执行计划](https://clickhouse.com/docs/reference/statements/explain)
