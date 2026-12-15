---
id: wal
title: WAL、提交确认与崩溃恢复
summary: 订单已提交，数据页还没写回磁盘，断电后如何恢复？
---

## 先写日志

修改页之前的恢复信息必须先持久化到相应日志位置。在正常持久化设置下，本地同步提交等待提交记录刷盘。检查点缩短恢复需要重放的范围，不要求每次下单都同步写所有数据页。

## 动手验证

```sql
SHOW synchronous_commit;
SHOW fsync;
SELECT pg_current_wal_insert_lsn(),pg_current_wal_flush_lsn();
```

## 独立练习

观察到两个位置相同，能证明异地副本也已经收到本单吗？副本落后时立即切换有何风险？

## 参考解答

只能说明本节点当时的日志进度。异步副本可能还没接收、落盘或重放，切换可能丢失已确认交易。分别约定本地持久性、同步复制策略和恢复点目标。

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/wal-intro.html)
