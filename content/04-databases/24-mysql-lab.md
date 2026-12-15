---
id: mysql-lab
title: 用两个会话观察 InnoDB 锁
summary: 用同一条库存记录重现锁等待，区分快照读、锁定读和条件更新。
isMilestone: true
extra: true
---

## 准备两个连接

在本地 MySQL 的同一个空库里打开两个终端。运行一次初始化 SQL。检查两个会话都使用 REPEATABLE-READ，必要时在开启事务前各自执行 SET SESSION。

```sql 初始化 · 只执行一次
CREATE TABLE stock_lab (
  id BIGINT PRIMARY KEY,
  available INT NOT NULL CHECK(available >= 0)
) ENGINE=InnoDB;
INSERT INTO stock_lab VALUES(1,1),(3,8);
SELECT @@transaction_isolation;
```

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

## 把等值查询改成范围查询

在全新的事务中让 A 执行 `SELECT * FROM stock_lab WHERE id BETWEEN 1 AND 3 FOR UPDATE`，B 尝试插入 id=2。可重复读下，观察 next-key lock 如何覆盖记录前的间隙。A 回滚释放锁，B 也回滚。换读已提交再试。

## 容易忽略的细节

- 若等待超时，先回滚两个会话，再把库存恢复到初值。死锁与锁等待超时要分别记录和处理。

## 验收清单

- [ ] 能解释旧快照为什么不妨碍写操作检查最新库存。 <!-- id:cmysql-lab_1 -->
- [ ] 留下 A、B 的执行顺序、影响行数和最终库存。 <!-- id:cmysql-lab_2 -->
- [ ] 对照唯一键等值查找与范围锁，记录插入是否等待。 <!-- id:cmysql-lab_3 -->

## 官方参考

- [MySQL · 事务隔离](https://dev.mysql.com/doc/refman/8.4/en/innodb-transaction-isolation-levels.html)
- [InnoDB · 锁](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking.html)
- [MySQL · EXPLAIN](https://dev.mysql.com/doc/refman/8.4/en/using-explain.html)
