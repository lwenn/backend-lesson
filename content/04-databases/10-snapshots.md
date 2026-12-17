---
id: snapshots
title: MVCC 与读一致性实验
summary: 同一笔事务先后两次查看余票，能读到不同值吗？
---

## 快照的取得时刻

在 PostgreSQL 的 MVCC 中，每个快照（Snapshot）规定了“当前语句能看见哪些已经提交的事务”。即使一行数据在内存里已经被并发事务改写，数据库仍能顺着行版本（`xmin`/`xmax`）找出符合当前快照的旧版本，因此普通 `SELECT` 永远不会阻塞写者，也不会被写者阻塞。

决定同一事务两次读取结果是否一致的关键，在于隔离级别获取快照的时机：

```text READ COMMITTED 与 REPEATABLE READ 时间线对比
时间   会话 A (READ COMMITTED)                  会话 B (自动提交)
t1     BEGIN;
t2     SELECT n FROM snap_demo; --> 返回 10
       (语句级快照: 仅含 t2 前已提交)
t3                                              UPDATE snap_demo SET n = 9; COMMIT;
t4     SELECT n FROM snap_demo; --> 返回 9!
       (新语句取新快照，看见 t3 的提交)

-------------------------------------------------------------------------------
时间   会话 A (REPEATABLE READ)                 会话 B (自动提交)
t1     BEGIN ISOLATION LEVEL REPEATABLE READ;
t2     SELECT n FROM snap_demo; --> 返回 10
       (事务级快照: 固定在首条语句时刻!)
t3                                              UPDATE snap_demo SET n = 9; COMMIT;
t4     SELECT n FROM snap_demo; --> 仍返回 10!
t5     UPDATE snap_demo SET n = n - 1;
       ──▶ 报错 SQLSTATE 40001: could not serialize access due to concurrent update!
```

对照两条时间线就能看清：`READ COMMITTED` 每条语句都会刷新快照，因此同一事务里可能读到不同值（不可重复读），但绝不会读到 B 尚未提交的脏数据；`REPEATABLE READ` 从首条非事务控制语句起锁定整笔事务的快照，若后续还要修改被并发提交改过的同一行，PostgreSQL 宁可报错 `40001` 回滚，也不会基于过期快照覆盖他人修改。

## 动手验证

准备两个独立的 `psql` 终端连接同一数据库。先提交初始化语句，再按时间线依次交替执行：

```sql 两个会话实验 MVCC 快照行为
-- 初始化（任一终端执行一次）
CREATE TABLE IF NOT EXISTS snap_demo AS SELECT 10 AS n;
TRUNCATE snap_demo;
INSERT INTO snap_demo VALUES (10);

-- 会话 A（先执行前两句后暂停，等会话 B 提交后再执行第三句）
BEGIN ISOLATION LEVEL READ COMMITTED;
SELECT n FROM snap_demo;
-- [此时切到会话 B 执行: UPDATE snap_demo SET n = n - 1;]
SELECT n FROM snap_demo;
COMMIT;
```

做完第一轮后，再把会话 A 改为 `BEGIN ISOLATION LEVEL REPEATABLE READ;`，重复同样步骤，观察第 4 步的输出；接着在 A 提交前尝试执行 `UPDATE snap_demo SET n = n - 1;`，观察报错信息。也可再加一组对照：把 B 包在 `BEGIN` 中暂不提交，验证 A 在两种隔离级别下都读不到 B 未提交的中间值。

## 独立练习

1. 在 `REPEATABLE READ` 实验中，B 提交把 `n` 从 `10` 改成 `9` 后，A 的第二次 `SELECT` 读到什么？此时 A 执行 `UPDATE` 为什么必须报错而不是像 `READ COMMITTED` 那样重算条件？
2. 业务代码捕获到 `SQLSTATE 40001` 时应该如何处理？

## 参考解答

1. A 的两次 `SELECT` 都读到 `10`。因为 `REPEATABLE READ` 承诺整笔事务面对一个一致的时间点，如果允许 A 基于 `10` 做过业务判断后再去修改已经变成 `9` 的最新版本，就会打破事务可重复读语义，因此必须抛出 `40001` 序列化冲突。
2. 捕获 `40001`（以及死锁 `40P01`）后，应完整回滚当前事务，从新事务重新查询最新数据、重新执行业务逻辑，并在有限次数内指数退避重试。

## 官方参考

- [PostgreSQL · 事务隔离与并发控制](https://www.postgresql.org/docs/current/transaction-iso.html)
- [PostgreSQL · MVCC 多版本并发控制简介](https://www.postgresql.org/docs/current/mvcc-intro.html)
