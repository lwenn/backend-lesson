---
id: innodb-logs
title: InnoDB 的 redo、undo 与 binlog
summary: 一次 MySQL 下单同时涉及哪些日志？
---

## 按恢复目标区分

redo 记录引擎恢复页修改所需的信息，undo 保存回滚或构造旧版本的依据，binlog 在服务器层记录逻辑变更，服务于复制和时间点恢复。提交协调要避免引擎提交与 binlog 记录不一致。

## 动手验证

```sql
SHOW VARIABLES WHERE Variable_name IN ('innodb_flush_log_at_trx_commit','sync_binlog','binlog_format');
SELECT trx_started,trx_state FROM information_schema.innodb_trx ORDER BY trx_started;
```

## 独立练习

一个只读长事务为什么可能让历史版本长期不能清理？观察到主库已经提交，是否代表副本已应用？

## 参考解答

在一致性读快照仍可能访问旧版本时，purge 不能越过可见性边界。副本还需接收及应用日志。分别检查长事务年龄、历史列表长度和副本应用进度，不能把三者当成同一指标。

## 官方参考

- [dev.mysql.com](https://dev.mysql.com/doc/refman/8.4/en/innodb-storage-engine.html)
