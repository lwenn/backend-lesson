---
id: snapshots
title: MVCC 与读一致性实验
summary: 同一笔事务先后两次查看余票，能读到不同值吗？
---

## 快照的取得时刻

PostgreSQL 默认 READ COMMITTED 每条语句获取新快照。REPEATABLE READ 在首次需要快照的语句确立快照，后续普通读取继续沿用。旧行版本为这些读者保留。

## 动手验证

```sql
-- 练习库先提交 CREATE TABLE snap_demo AS SELECT 10 AS n;
-- 会话 A
BEGIN ISOLATION LEVEL READ COMMITTED;
SELECT n FROM snap_demo;
-- B 在自动提交模式执行 UPDATE snap_demo SET n=n-1;
SELECT n FROM snap_demo;
COMMIT;
```

## 独立练习

在另一次实验里把 A 改成 REPEATABLE READ，B 仍成功提交。A 再去更新同一行会怎样？

## 参考解答

第一次读到 10 和 9；第二轮从 9 开始，两次都看到 9。此时更新已经被并发改写的行可能报序列化失败，需要从事务开始重新执行，不能沿用旧的业务判断。

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/transaction-iso.html)
