---
id: deadlock
title: 死锁、锁顺序与重试
summary: 组合套票同时锁定 A 场和 B 场，偶尔一笔订单突然失败。
---

## 等待环

事务甲持有 A 等待 B，乙持有 B 等待 A。数据库检测环后会中止其中一个事务。加长超时无法消除环。多个资源统一按稳定键排序再锁定可以消除这一类反向依赖。

把正在等待者画在箭头起点、持有锁的人画在终点。若只有乙指向甲，甲仍可以正常结束。增加甲指向乙后，任何一方都要等另一方先结束才能继续，数据库只能中止其中一笔。重试时要从新的事务重新读取库存，因为此前读到的值已经可能失效。

## 案例推演

在独立 PostgreSQL 练习库执行一次建表，两个 psql 终端连接同一数据库。临时表无法跨会话共享，此处使用独立的练习表。

```sql
CREATE TABLE lock_demo(id int PRIMARY KEY);
INSERT INTO lock_demo VALUES (1),(2);
```

按下列顺序逐条执行，执行到第 3 步时甲会阻塞，直接切到乙继续。可在 psql 先执行 `\set VERBOSITY verbose` 显示 SQLSTATE。

| 步骤 | 会话甲 | 会话乙 |
| --- | --- | --- |
| 1 | BEGIN | BEGIN |
| 2 | SELECT * FROM lock_demo WHERE id=1 FOR UPDATE | SELECT * FROM lock_demo WHERE id=2 FOR UPDATE |
| 3 | SELECT * FROM lock_demo WHERE id=2 FOR UPDATE | 暂不操作 |
| 4 | 等待 | SELECT * FROM lock_demo WHERE id=1 FOR UPDATE |
| 5 | ROLLBACK | ROLLBACK |

每条语句末尾补上分号。数据库会选择一个受害者，不能依赖固定的失败顺序。再让两个会话都先锁 1 后锁 2。甲拿到两把锁后立即提交，乙应在甲提交后继续。

```sql 第三个会话查看等待关系
SELECT pid, pg_blocking_pids(pid) AS blockers,
       now() - xact_start AS age, wait_event, query
FROM pg_stat_activity
WHERE datname = current_database() AND wait_event_type = 'Lock';
```

## 独立练习

如果只出现长等待，没有 40P01，是否仍可能是锁问题？

## 参考解答

单向阻塞不构成环。用 pg_blocking_pids 查阻塞者及其事务年龄。对死锁受害者回滚并有限重试整笔操作，外部通知放到提交之后，防止重试重复产生副作用。

## 验收清单

- [ ] 在两个会话复现 40P01，并记录发生等待的语句。 <!-- id:deadlock-1 -->
- [ ] 统一锁顺序后验证第二个事务能继续执行。 <!-- id:deadlock-2 -->

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/explicit-locking.html)
