---
id: innodb-logs
title: InnoDB 的 redo、undo 与 binlog
summary: 一次 MySQL 下单同时涉及哪些日志？
extra: true
---

## 按恢复目标区分三种日志

一笔 MySQL 事务修改余票（`10 -> 9`）并提交，背后同时有三份日志各司其职：

- **undo log（引擎层）**：记录修改前的值（`10`）。用于事务中途 `ROLLBACK` 撤销更改，以及给其它正在运行的老快照构造 MVCC 历史版本。
- **redo log（引擎层）**：物理日志，记录“哪一页的哪个偏移量改了什么”。保证哪怕 Buffer Pool 里的脏页还没刷回磁盘就断电，重启也能重做已提交修改（WAL 思想）。
- **binlog（Server 层）**：逻辑变更日志（常用 `ROW` 格式记录行级前后镜像），用于主从复制和按时间点恢复（PITR）。

为了让 InnoDB 的 `redo log` 和 Server 层的 `binlog` 绝不出现“主库提交了但从库没收到（或相反）”的分裂状态，MySQL 采用**内部两阶段提交（2PC）**协调两者：

```text InnoDB redo log 与 binlog 两阶段提交 (2PC) 流程
1. 写 undo log (记录旧值 10) ──▶ 修改 Buffer Pool 脏页 (改为 9)
2. 写 redo log 置为 PREPARE 状态，并按参数刷盘
3. 写 binlog 逻辑变更记录，并按 sync_binlog 刷盘
4. 提交 redo log 置为 COMMIT 状态，返回客户端 "提交成功"

崩溃恢复裁决规则 (重启检查处于 PREPARE 状态的 redo 事务):
  ├── binlog 中已完整写入该事务的 XID ──▶ 自动提交 (保证主从与备份一致!)
  └── binlog 中没有该事务的完整记录   ──▶ 自动回滚 (利用 undo 撤销脏页)
```

## 刷盘双 1 参数与动手验证

真正决定 MySQL 宕机时丢不丢已提交订单的，是 `innodb_flush_log_at_trx_commit` 与 `sync_binlog` 两个参数（俗称“双 1 配置”）：

| 参数 | 取值 `0` | 取值 `1`（金融/交易推荐） | 取值 `2` / `N` |
| --- | --- | --- | --- |
| `innodb_flush_log_at_trx_commit` | 每秒后台写 OS 缓存并刷盘（进程崩可能丢 1 秒） | **每次 COMMIT 同步 `fsync` 落盘** | 每次写到 OS 缓存，每秒 `fsync`（整机断电仍可能丢） |
| `sync_binlog` | 由操作系统决定何时刷盘 | **每次 COMMIT 同步 `fsync` 落盘** | 累计 N 次提交才刷盘一次 |

在本地 MySQL 会话中运行下面语句查看当前持久性配置，并排查是否有长事务卡住历史版本清理：

```sql 查看日志刷盘策略与活跃长事务
SHOW VARIABLES WHERE Variable_name IN (
    'innodb_flush_log_at_trx_commit',
    'sync_binlog',
    'binlog_format'
);

SELECT trx_id, trx_started, trx_state, trx_mysql_thread_id
FROM information_schema.innodb_trx
ORDER BY trx_started;
```

## 独立练习

1. 为什么一个只读不写的长事务（比如后台忘记 `COMMIT` 的查询会话）会导致 InnoDB 的 `undo` 空间和历史列表长度持续膨胀？
2. 观察到主库 `COMMIT` 已返回成功，能直接认为只读从库也已经可以查到这笔订单吗？

## 参考解答

1. 在 `REPEATABLE READ` 下，这个只读长事务的一致性读视图（Read View）一直挂在最老的边界上；只要它还可能访问更新前的旧行版本，InnoDB 后台 `purge` 线程就不能越过它的可见性边界清理后续产生的 `undo log`，久而久之拖垮查询速度与磁盘。
2. 不能。主库“双 1”提交成功只保证本地 `redo` 与 `binlog` 落盘，从库还需经历网络拉取、写入 `relay log` 和 SQL 线程/多线程回放应用。排查时需分别查看长事务年龄、历史列表长度（History list length）与从库复制延迟（`Seconds_Behind_Source`）。

## 官方参考

- [MySQL · InnoDB 存储引擎架构](https://dev.mysql.com/doc/refman/8.4/en/innodb-storage-engine.html)
- [MySQL · 二进制日志与事务复制控制](https://dev.mysql.com/doc/refman/8.4/en/replication-options-binary-log.html)
