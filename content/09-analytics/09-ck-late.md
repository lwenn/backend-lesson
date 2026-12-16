---
id: ck-late
title: 事件时间、接收时间与迟到数据
summary: 跨午夜的售票记录究竟归入哪一天？
extra: true
---

## 保留两种时间

业务发生时间用于销量归属，接收时间用于监测延迟。统一存储时区，在报表边界转换为业务时区。半开区间避免边界记录同时归入两天。

若出票发生在 23:58，网络恢复后到次日 00:15 才入库，按接收日汇总会把这张票推迟一天。应保存两个时间字段，一个确定业务归属，另一个用于计算到达延迟。日汇总可以先标为暂定，在迟到窗口内重新计算受影响的日期。

## 动手验证

```sql
SELECT toDateTime('2026-05-01 16:05:00','UTC') AS issued,
toDate(issued,'Asia/Shanghai') AS sales_day,
dateDiff('minute',issued,issued+INTERVAL 17 MINUTE) AS delay_min;
```

示例中 UTC 的 5 月 1 日 16:05 对应上海的 5 月 2 日 00:05，记录应归入 5 月 2 日，延迟为 17 分钟。查询这一天时将本地两端零点分别换算成 UTC，再使用大于等于起点、小于终点的范围。恰在终点发生的交易只会计入次日。

## 独立练习

上海报表日期是哪一天？若任务只回算最近 10 分钟，晚到 17 分钟的记录如何处理？

## 参考解答

当地为 5 月 2 日 00:05。按接收时间捕获增量，再按事件时间重算受影响日期。对关账后的变更单列更正记录，避免默默改写已经导出的报表。

## 官方参考

- [clickhouse.com](https://clickhouse.com/docs/sql-reference/functions/date-time-functions)
