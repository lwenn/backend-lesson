---
id: innodb-logs
title: InnoDB 的 redo、undo 与 binlog
summary: 一次 MySQL 下单同时涉及哪些日志？
---

## 按恢复目标区分

redo 记录引擎恢复页修改所需的信息，undo 保存回滚或构造旧版本的依据，binlog 在服务器层记录逻辑变更，服务于复制和时间点恢复。提交协调要避免引擎提交与 binlog 记录不一致。

假设事务把余票从 10 改为 9。旧快照仍可借助 undo 构造出 10，执行回滚也需要它。崩溃后磁盘页若还是旧内容，恢复过程可以依据 redo 重做修改，并处理未完成的事务。启用 binlog 后还要协调引擎提交与变更日志的结果，避免主库和复制端对同一笔交易作出不同判断。

## 动手验证

```sql
SHOW VARIABLES WHERE Variable_name IN ('innodb_flush_log_at_trx_commit','sync_binlog','binlog_format');
SELECT trx_started,trx_state FROM information_schema.innodb_trx ORDER BY trx_started;
```

第一组参数分别涉及 redo 的提交刷盘、binlog 同步及记录格式。只检查其中一个不能推断整个系统的持久性。第二条查询按开始时间找长事务。若事务长时间保留旧快照，清理线程就可能需要保留更多历史版本。结合事务实际工作内容判断是否遗漏提交。

## 独立练习

一个只读长事务为什么可能让历史版本长期不能清理？观察到主库已经提交，是否代表副本已应用？

## 参考解答

在一致性读快照仍可能访问旧版本时，purge 不能越过可见性边界。副本还需接收及应用日志。分别检查长事务年龄、历史列表长度和副本应用进度，不能把三者当成同一指标。

## 官方参考

- [dev.mysql.com](https://dev.mysql.com/doc/refman/8.4/en/innodb-storage-engine.html)
