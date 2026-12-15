---
id: replica
title: 读写分离与写后可见性
summary: 下单成功立刻查详情却返回 404，几秒后又出现。
---

## 重放落后于提交

异步复制需要发送、写入、刷盘、重放。副本已接收也不代表查询可见。需要读己之写时，可以把这次查询固定到主库，或等待副本重放到已确认的日志位置。

## 动手验证

```sql
-- 主库查看每个副本的进度
SELECT application_name,state,
pg_wal_lsn_diff(pg_current_wal_lsn(),replay_lsn) AS bytes_behind FROM pg_stat_replication;
```

## 独立练习

落后 1MB 是否代表落后 1 秒？副本在允许时间内仍未追上，该返回不存在吗？

## 参考解答

字节差需要结合当前日志速率解释，空闲时上次重放时间也可能很久。超出预算时回主库或明确返回状态未同步，不能把暂不可见解释为订单不存在。

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/warm-standby.html)
