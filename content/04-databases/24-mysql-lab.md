---
id: mysql-lab
title: 用两个会话观察 InnoDB 锁
summary: 用同一条库存记录重现锁等待，区分快照读、锁定读和条件更新。
isMilestone: true
extra: true
---

## 准备两个连接

在本地 MySQL 的同一个空库里打开两个终端。运行一次初始化 SQL。检查两个会话都使用 REPEATABLE-READ，必要时在开启事务前各自执行 `SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ;`。

```sql 初始化 · 只执行一次
CREATE TABLE stock_lab (
  id BIGINT PRIMARY KEY,
  available INT NOT NULL CHECK(available >= 0)
) ENGINE=InnoDB;
INSERT INTO stock_lab VALUES(1,1),(3,8);
SELECT @@transaction_isolation;
```

先在两个终端分别运行 `SELECT CONNECTION_ID()`，确认会话编号不同。在同一连接上交替执行两组语句不会产生真正的锁竞争。每次切换终端时记下哪些语句已执行、哪些修改尚未提交，以及此时其他事务是否可以看到。

## 会话 A 先拿锁

执行后先别提交。切换到 B 执行下一组语句，确认发生等待后，再回来运行最后的 COMMIT。

```sql 会话 A · MySQL
START TRANSACTION;
SELECT available FROM stock_lab WHERE id=1 FOR UPDATE;
UPDATE stock_lab SET available=available-1
 WHERE id=1 AND available>0;
-- 等 B 的更新进入等待后，单独执行下一句
-- COMMIT;
```

A 根据主键找到余量 1，取得排他锁并修改为 0。锁会一直持有到事务结束。此时 A 自己能读到新值，B 的普通一致性读仍能通过旧版本看见 1。若 A 使用自动提交并漏掉显式开启事务，语句返回时锁可能已经释放。

## 会话 B 先读再写

普通一致性读可以读到旧版本 1。条件更新要等待 A，A 提交后条件不成立，受影响行数应为 0。结束事务再读，余量为 0。

```sql 会话 B · MySQL
START TRANSACTION;
SELECT available FROM stock_lab WHERE id=1;
UPDATE stock_lab SET available=available-1
 WHERE id=1 AND available>0;
SELECT ROW_COUNT();
COMMIT;
SELECT available FROM stock_lab WHERE id=1;
```

第一轮结束后在事务外执行 `UPDATE stock_lab SET available=1 WHERE id=1;` 恢复初值。再做一次对照，把 A 的最终决定换成回滚。B 在等待解除后看到可用库存恢复为 1，因此能够完成扣减。两轮实验的初次查询可能完全相同，真正区别在于更新时对最新记录的检查结果。

## 把等值查询改成范围查询

在全新的事务中让 A 执行 `SELECT * FROM stock_lab WHERE id BETWEEN 1 AND 3 FOR UPDATE`，B 尝试插入 id=2。可重复读下，观察 next-key lock 如何覆盖记录前的间隙。A 回滚释放锁，B 也回滚。换读已提交再试。

索引里目前只有 1 和 3。范围扫描时，除了锁定已有记录，InnoDB 在可重复读下还可能保护它们之间的空隙，以免事务再次按相同范围锁定读取时出现新行。B 插入 2 正好落在该空隙内。把隔离级别改为 READ COMMITTED 后，普通范围搜索通常不再使用这种间隙锁，但外键和重复键检查仍有例外。

## 容易忽略的细节

- 若等待超时，先回滚两个会话，再把库存恢复到初值。死锁与锁等待超时要分别记录和处理。
- 一个事务等待另一个事务释放行锁，持锁者仍能提交时，等待本身并不构成死锁。只有等待关系形成环，相关事务才无法自行继续。重试前先确认回滚范围，避免把尚未结束的事务交还连接池。

## 验收清单

- [ ] 能解释旧快照为什么不妨碍写操作检查最新库存。 <!-- id:cmysql-lab_1 -->
- [ ] 留下 A、B 的执行顺序、影响行数和最终库存。 <!-- id:cmysql-lab_2 -->
- [ ] 对照唯一键等值查找与范围锁，记录插入是否等待。 <!-- id:cmysql-lab_3 -->

## 官方参考

- [MySQL · 事务隔离](https://dev.mysql.com/doc/refman/8.4/en/innodb-transaction-isolation-levels.html)
- [InnoDB · 锁](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking.html)
- [MySQL · EXPLAIN](https://dev.mysql.com/doc/refman/8.4/en/using-explain.html)
