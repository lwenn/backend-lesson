---
id: ck-late
title: 事件时间、接收时间与迟到数据
summary: 跨午夜的售票记录究竟归入哪一天？
extra: true
---

## 保留两种时间

出票发生在 `23:58`，由于网络抖动或消费积压，直到次日 `00:15` 才写入 ClickHouse。如果只存一个时间字段并直接取入库时间，这张票就会被错算到第二天；如果只存事件时间，任务每 10 分钟只重算最近 10 分钟的事件窗口，晚到 17 分钟的记录又会被永久漏掉。

正确的做法是在明细表同时保留两个时间字段，并按半开区间划分时区边界：

- `event_time`（事件时间）：业务真实发生时刻，决定这笔成交归属哪一个营业日（Sales Day）。
- `ingested_at`（接收时间）：写入分析库的时刻，用于计算端到端到达延迟，以及让定时任务找出“刚刚新到了哪些迟到数据”。
- **统一存储 UTC，报表侧再换算本地时区**：用 `[本地零点转 UTC, 次日零点转 UTC)` 半开区间筛选，确保恰在零点整成交的记录只归入新的一天。

## 动手验证：迟到事件建表与按分区重算

先执行一段时间换算查询，确认 `UTC 2026-05-01 16:05:00` 对应上海时区 `2026-05-02 00:05:00`，以及两者相差 17 分钟的计算方式：

```sql ClickHouse · 时区转换与延迟计算
SELECT
  toDateTime('2026-05-01 16:05:00', 'UTC') AS event_time,
  toDate(event_time, 'Asia/Shanghai') AS sales_day,
  dateDiff('minute', event_time, event_time + INTERVAL 17 MINUTE) AS delay_min;
```

接着创建含 `event_time` 与 `ingested_at` 的明细表和按上海营业日分区的日汇总表，插入正常数据与一笔迟到 17 分钟的跨午夜事件，演示如何用**水位线（Watermark）**判断迟到并按受影响分区重算：

```sql ClickHouse · 迟到事件建表与重算演示
CREATE TABLE IF NOT EXISTS late_events (
  msg_id String,
  event_id UInt64,
  event_time DateTime('UTC'),
  ingested_at DateTime('UTC'),
  amount_cents UInt64
) ENGINE = MergeTree
PARTITION BY toYYYYMMDD(toTimeZone(event_time, 'Asia/Shanghai'))
ORDER BY (event_id, event_time, msg_id);

CREATE TABLE IF NOT EXISTS daily_sales_summary (
  sales_day Date,
  event_id UInt64,
  gross_cents UInt64
) ENGINE = MergeTree
PARTITION BY toYYYYMMDD(sales_day)
ORDER BY (sales_day, event_id);

-- 5月1日上海时间 23:50（UTC 15:50）准时到达；5月1日 23:58（UTC 15:58）晚到 17 分钟于次日 00:15 才入库
INSERT INTO late_events VALUES
('m1', 7, '2026-05-01 15:50:00', '2026-05-01 15:50:05', 9900),
('m2', 7, '2026-05-01 15:58:00', '2026-05-01 16:15:00', 8900);

-- 1. 利用 ingested_at 窗口（例如最近 30 分钟入库）探测受影响的营业日分区
SELECT DISTINCT toDate(event_time, 'Asia/Shanghai') AS affected_day,
       max(dateDiff('minute', event_time, ingested_at)) AS max_delay_min
FROM late_events
WHERE ingested_at >= '2026-05-01 16:00:00'
GROUP BY affected_day;

-- 2. 在临时表重算受影响日期（2026-05-01），再用 REPLACE PARTITION 原子替换目标分区
CREATE TABLE IF NOT EXISTS daily_sales_staging AS daily_sales_summary;
TRUNCATE TABLE daily_sales_staging;

INSERT INTO daily_sales_staging
SELECT
  toDate(event_time, 'Asia/Shanghai') AS sales_day,
  event_id,
  sum(amount_cents) AS gross_cents
FROM late_events
WHERE toDate(event_time, 'Asia/Shanghai') = toDate('2026-05-01')
GROUP BY sales_day, event_id;

ALTER TABLE daily_sales_summary
  REPLACE PARTITION '20260501' FROM daily_sales_staging;

SELECT * FROM daily_sales_summary ORDER BY sales_day, event_id;
```

整个流程的核心思路是：**按接收时间 `ingested_at` 增量扫描，按事件时间 `event_time` 定位受影响的营业日分区并做幂等整区替换**。业务上还可以设定一条水位线（例如“T+1 凌晨 02:00 之前标记为暂定报表，02:00 之后关账”）：水位线内的迟到数据自动触发 `REPLACE PARTITION` 静默修正；超过关账窗口才到达的极端迟到记录，则单列一条冲正/补录流水，避免默默改写已经发给财务的结账报表。

## 独立练习

如果一条记录发生于上海时间 `2026-05-02 00:05`，它的 `sales_day` 是哪一天？如果定时汇总任务每 10 分钟只重算 `event_time >= now() - 10m`，晚到 17 分钟的记录为什么会丢失，应如何改造？

## 参考解答

上海报表日期为 `2026-05-02`。定时任务如果直接按 `event_time` 往前倒推 10 分钟重算，晚到 17 分钟的记录已经落在窗口之外，永远不会被选进重算批次。正确做法是用 `ingested_at >= 水位线` 捕获最新入库的全部事件，取出这些事件对应的 `toDate(event_time, 'Asia/Shanghai')` 集合，再针对受影响的营业日整天（或整分区）重算后通过 `REPLACE PARTITION` 原子替换。

## 官方参考

- [ClickHouse · 日期与时间函数](https://clickhouse.com/docs/sql-reference/functions/date-time-functions)
- [ClickHouse · 分区操作（REPLACE PARTITION）](https://clickhouse.com/docs/sql-reference/statements/alter/partition)
