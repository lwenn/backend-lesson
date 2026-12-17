---
id: deadlock
title: 死锁、锁顺序与重试
summary: 组合套票同时锁定 A 场和 B 场，偶尔一笔订单突然失败。
---

## 等待环：为什么加长超时救不了死锁

当多个事务需要同时锁定两行以上资源，却按相反顺序加锁时，就会形成无法自行解开的等待环：

```text 死锁等待环 (A -> B -> A) 与有序加锁对比
情况一：反向加锁导致死锁 (SQLSTATE 40P01)
  会话甲: 持有 Lock(id=1) ──等待──▶ Lock(id=2)
                                        ▲
                                     持有 │
                                        │
  会话乙: Lock(id=1) ◀──等待── 持有 Lock(id=2)
  ──▶ 检测成环！PostgreSQL 约 1 秒(deadlock_timeout)后强制中止其中一方

情况二：统一按主键升序加锁 (1 -> 2)
  会话甲: 持有 Lock(id=1) ──▶ 获取 Lock(id=2) ──▶ COMMIT 释放全部锁
  会话乙: 等待 Lock(id=1) ──────────────────────▶ 唤醒并继续！
```

把“等待者”画在箭头起点、“持锁者”画在终点。单向等待（`乙 -> 甲`）只要甲提交就能解开，不算死锁；一旦再出现 `甲 -> 乙` 形成闭合环，两方谁都无法前进，加长 `lock_timeout` 只是白白拖长阻塞时间。唯一根治办法是在所有代码路径里**按稳定键（如主键 ID 升序）统一加锁顺序**，同时在事务层捕获 `40P01` 做整事务重试。

## 案例推演

在独立 PostgreSQL 练习库执行一次建表，然后用两个 `psql` 终端连接同一数据库（临时表无法跨会话共享，此处使用普通表）。建议先在两个终端执行 `\set VERBOSITY verbose` 以便打印完整 `SQLSTATE`。

```sql 初始化测试表
CREATE TABLE IF NOT EXISTS lock_demo (id int PRIMARY KEY);
TRUNCATE lock_demo;
INSERT INTO lock_demo VALUES (1), (2);
```

按下面时间表逐条执行。执行到第 3 步时会话甲会卡住等待，立刻切到乙继续第 4 步：

| 步骤 | 会话甲 | 会话乙 |
| --- | --- | --- |
| 1 | `BEGIN;` | `BEGIN;` |
| 2 | `SELECT * FROM lock_demo WHERE id=1 FOR UPDATE;` | `SELECT * FROM lock_demo WHERE id=2 FOR UPDATE;` |
| 3 | `SELECT * FROM lock_demo WHERE id=2 FOR UPDATE;`（阻塞） | 暂不操作 |
| 4 | 等待约 1 秒后一方报 `40P01` | `SELECT * FROM lock_demo WHERE id=1 FOR UPDATE;` |
| 5 | `ROLLBACK;` | `ROLLBACK;` |

数据库会随机挑一个代价较低的事务作为“受害者”中止（不能假设总是乙失败）。接着重做一轮验证消除死锁：让甲和乙都先执行 `WHERE id=1 FOR UPDATE` 再执行 `WHERE id=2 FOR UPDATE`，甲提交后乙会自动唤醒继续。演练期间可以另开第三个终端观察锁等待视图：

```sql 第三个会话查看阻塞链
SELECT pid,
       pg_blocking_pids(pid) AS blockers,
       now() - xact_start    AS age,
       wait_event,
       query
FROM pg_stat_activity
WHERE datname = current_database()
  AND wait_event_type = 'Lock';
```

## 独立练习

线上监控告警出现大量长达 10 秒的 SQL 等待，但日志里一条 `40P01` 死锁错误都没有，是否代表问题与数据库锁无关？

## 参考解答

依然可能是严重的锁等待！单向阻塞（例如一个长事务或慢批量更新一直占着热点行锁，后面 100 个请求单向排队等待它）不会成环，因此不会触发 `40P01`。应立即用 `pg_blocking_pids(pid)` 找出队头的阻塞者及其事务持续时间 `age`；对确实触发 `40P01` 的死锁受害者，则回滚后从新事务重新读库并在有限次数内重试，且发短信/外部回调必须放在 `COMMIT` 之后避免重复触发副作用。

## 验收清单

- [ ] 在两个会话复现 40P01，并记录发生等待的语句。 <!-- id:deadlock-1 -->
- [ ] 统一锁顺序后验证第二个事务能继续执行。 <!-- id:deadlock-2 -->

## 官方参考

- [PostgreSQL · 显式锁定与死锁检测](https://www.postgresql.org/docs/current/explicit-locking.html)
- [PostgreSQL · 事务锁与活动监控](https://www.postgresql.org/docs/current/monitoring-stats.html)
