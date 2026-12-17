---
id: mysql-lab
title: 用两个会话观察 InnoDB 锁
summary: 用同一条库存记录重现锁等待，区分快照读、锁定读和条件更新。
isMilestone: true
milestoneBadge: 选修实战
extra: true
---

## 准备两个连接与理解区间锁类型

在本地 MySQL 的同一个空库里打开两个终端，先运行一次初始化 SQL。确认两个会话都使用 `REPEATABLE-READ`，必要时在开启事务前各自执行 `SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ;`。

```sql 初始化 · 只执行一次
CREATE TABLE stock_lab (
  id BIGINT PRIMARY KEY,
  available INT NOT NULL CHECK (available >= 0)
) ENGINE=InnoDB;
INSERT INTO stock_lab VALUES (1, 1), (3, 8);
SELECT @@transaction_isolation;
```

在实验前先明确 InnoDB 在 `REPEATABLE READ` 下针对索引区间使用的三种锁粒度（假设索引中目前只有主键 `1` 和 `3`）：

```text Record Lock、Gap Lock 与 Next-Key Lock 锁区间示意图
索引键值分布:   (-∞) ────── [ id=1 ] ────── (1, 3) ────── [ id=3 ] ────── (+∞)
                              │                │              │
1. Record Lock (记录锁):     只锁索引记录本身 (例如唯一索引等值命中 id=1)
2. Gap Lock    (间隙锁):                      只锁记录间的开区间空隙 (1, 3)
3. Next-Key Lock (临键锁):   Record + 前置 Gap，左开右闭区间 (-∞, 1] 与 (1, 3]
```

先在两个终端分别运行 `SELECT CONNECTION_ID();`，确认会话编号不同。每次切换终端时记下哪些语句已执行、哪些修改尚未提交。

## 会话 A 先拿锁

执行后先别提交。切换到 B 执行下一组语句，确认发生等待后，再回来运行最后的 `COMMIT`。

```sql 会话 A · MySQL
START TRANSACTION;
SELECT available FROM stock_lab WHERE id = 1 FOR UPDATE;
UPDATE stock_lab SET available = available - 1
 WHERE id = 1 AND available > 0;
-- 等 B 的更新进入等待后，单独执行下一句
-- COMMIT;
```

A 根据主键唯一等值命中 `id = 1`，只施加了 `Record Lock`（排他行锁）并把余量改为 `0`，锁会一直持有到事务结束。此时 A 自己能读到新值，而 B 发起的普通 `SELECT`（快照读）仍会顺着 `undo` 链读到旧版本 `1`。

## 会话 B 先读再写

普通一致性读可以读到旧版本 `1`。但随后的 `UPDATE` 属于**当前读（Current Read）**，会申请最新记录上的排他锁因此阻塞等待 A；A 提交后条件 `available > 0` 不再成立，`ROW_COUNT()` 应为 `0`。结束事务再读，余量为 `0`。

```sql 会话 B · MySQL
START TRANSACTION;
SELECT available FROM stock_lab WHERE id = 1;
UPDATE stock_lab SET available = available - 1
 WHERE id = 1 AND available > 0;
SELECT ROW_COUNT();
COMMIT;
SELECT available FROM stock_lab WHERE id = 1;
```

第一轮结束后在事务外执行 `UPDATE stock_lab SET available = 1 WHERE id = 1;` 恢复初值，再做一次对照：把 A 的最终决定换成 `ROLLBACK`。B 在等待解除后看到最新库存恢复为 `1`，因此更新成功且 `ROW_COUNT()` 为 `1`。

## 把等值查询改成范围查询

在全新的事务中让 A 执行 `SELECT * FROM stock_lab WHERE id BETWEEN 1 AND 3 FOR UPDATE;`，接着让 B 尝试执行 `INSERT INTO stock_lab VALUES (2, 5);`。在 `REPEATABLE READ` 下，范围锁定读会动用 **Next-Key Lock** 与间隙锁覆盖 `(1, 3)` 这段空隙，阻止事务期间冒出幻影新行，因此 B 插入 `id = 2` 会直接陷入等待！

随后让 A 和 B 都 `ROLLBACK`。接着在两个会话都把隔离级别改为 `SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED;` 后再重复刚才的范围查询与插入对照：在 `READ COMMITTED` 下，普通范围锁定读释放了大部分间隙锁（仅外键与唯一键冲突检查仍保留必要间隙检查），B 插入 `id = 2` 通常能立即成功。

## 容易忽略的细节

- 若等待超过 `innodb_lock_wait_timeout`（默认 50 秒）报错，先 `ROLLBACK` 两个会话，再把库存恢复到初值。锁等待超时（单向堵塞）与死锁（`1213` 成环立即回滚）原因完全不同。
- 业务代码向连接池归还连接前，必须确保 `START TRANSACTION` 已经显式 `COMMIT` 或 `ROLLBACK`，否则残留在连接里的隐式锁会继续拖垮下一个复用到该连接的请求。

## 验收清单

- [ ] 能解释旧快照为什么不妨碍写操作检查最新库存。 <!-- id:cmysql-lab_1 -->
- [ ] 留下 A、B 的执行顺序、影响行数和最终库存。 <!-- id:cmysql-lab_2 -->
- [ ] 对照唯一键等值查找与范围锁，记录插入是否等待。 <!-- id:cmysql-lab_3 -->

## 官方参考

- [MySQL · 事务隔离级别](https://dev.mysql.com/doc/refman/8.4/en/innodb-transaction-isolation-levels.html)
- [MySQL · InnoDB 锁类型与间隙锁](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking.html)
- [MySQL · EXPLAIN 执行计划](https://dev.mysql.com/doc/refman/8.4/en/using-explain.html)
