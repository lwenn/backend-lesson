---
id: two-phase
title: 两阶段提交与悬而未决的事务
summary: 画出 2PC Prepare 与 Commit 时序及故障时刻表，解剖三大致命缺点，并用 PostgreSQL 预备事务演练排查与人工兜底。
---

## 准备意味着持久承诺

如果一笔订单要求同时在「余额库」扣钱和在「座位库」锁定席位，且两个库是相互独立的 PostgreSQL 实例，单机本地事务无法同时覆盖两边。**两阶段提交（2PC, Two-Phase Commit）**引入一个协调者（Coordinator）把提交动作拆成两步：

1. **Prepare（准备阶段）**：协调者询问所有参与者「能否提交」，各参与者把撤销/重做 WAL 日志刷盘并**锁住相关数据行**，进入 `PREPARED`（`IN_DOUBT` 悬停）状态后回答 `YES` 或 `NO`。
2. **Commit / Abort（提交或回滚阶段）**：只有全部参与者都回答 `YES`，协调者才把最终决定 `COMMIT` 持久化到自己的日志里，然后依次通知大家正式提交并释放行锁；只要有任何一人回答 `NO` 或超时，就通知全员 `ROLLBACK`。

```text 2PC 正常时序与协调者崩溃阻塞窗口
  协调者 (Coordinator)              余额库 (Participant A)         座位库 (Participant B)
         │                                   │                             │
         ├── 1. Prepare ────────────────────▶│ (写 WAL, 持锁进入 PREPARED) │
         ├── 1. Prepare ─────────────────────┼────────────────────────────▶│ (写 WAL, 持锁)
         │◀─ YES ────────────────────────────┤                             │
         │◀─ YES ────────────────────────────┼─────────────────────────────┤
         │                                   │                             │
     [写入本地 COMMIT 决定日志]              │                             │
         ├── 2. Commit ─────────────────────▶│ (正式提交并释放锁)          │
         │                                   │                             │
         X  <──【崩溃阻塞窗口！】协调者在此宕机或网络永久中断！              │
         │      座位库只知道自己投了 YES，不知道余额库是否已提交，          │
         │      既不敢擅自提交也不敢擅自回滚，只能一直死死占着席位行锁！   │
```

## 故障时刻表：2PC 的三大致命缺点

在真实高并发交易系统中，2PC 极少用于面向用户的前端下单链路，因为它存在三个结构性缺陷：

| 故障时刻与致命缺点 | 发生了什么 | 为什么危险与工程后果 |
| --- | --- | --- |
| **缺点 1：同步阻塞，持锁时间极长** | 从 `Prepare` 开始直到全部节点完成 `Commit`，各库行锁全程不释放 | 跨机房多次网络 RTT 与落盘等待被全部叠加进数据库行锁生命周期，热点场次一并发就把连接池与行锁排队打爆 |
| **缺点 2：协调者单点崩溃，参与者悬停 `IN_DOUBT`** | 全员投完 `YES` 后协调者在通知阶段前宕机（未发出任何 `Commit`） | 所有参与者处于 `PREPARED` 态，哪怕机器重启也必须把悬停事务和行锁重新挂上，死锁热门库存直到协调者恢复 |
| **缺点 3：第二阶段部分提交、部分失败导致脑裂** | 协调者向余额库发出 `Commit` 成功扣款后彻底崩溃，或座位库磁盘永久损坏未收到 `Commit` | 余额库已本地提交不可逆转，座位库仍悬停甚至被误操作回滚，**直接酿成「钱扣了但没占座」的数据脑裂事故** |

```text 缺点 3 演示：第二阶段部分提交导致的数据脑裂现场
  协调者写入 COMMIT 决定 ──▶ 发 Commit 给余额库 ──▶ [余额库已扣款成功并释放锁！]
                         └──▶ 发 Commit 给座位库 ──X (协调者失联或座位库拒绝/损坏)
  结果：余额库既成事实不可回滚，座位库悬停 IN_DOUBT；人工若误判回滚座位库，直接导致钱扣了没锁座！
```

## 动手验证与 `pg_prepared_xacts` 人工兜底实操

在启用了 `max_prepared_transactions > 0` 的 PostgreSQL 测试库上（生产默认通常为 `0` 禁用，避免意外留下僵尸事务），可以直接演练预备事务观察锁持有，并掌握线上应急排查与兜底 SQL：

```sql PostgreSQL 两阶段事务实操、阻塞排查与人工兜底
-- 1. 阶段一：执行 PREPARE TRANSACTION（哪怕客户端断开连接，行锁依然永久保留！）
BEGIN;
UPDATE events SET available_stock = available_stock - 1 WHERE id = 1;
PREPARE TRANSACTION 'tx_order_42';

-- 2. 事故现场排查：列出所有悬而未决的预备事务，按存活年龄从长到短排查
SELECT gid, prepared, now() - prepared AS age, owner, database
FROM pg_prepared_xacts
ORDER BY prepared ASC;

-- 排查究竟是哪条预备事务正阻塞着业务请求（pid 为空或通过 locktype='transactionid' 关联）
SELECT l.locktype, l.mode, l.granted, px.gid, px.prepared
FROM pg_locks l
JOIN pg_prepared_xacts px ON l.virtualtransaction = ('-1/' || px.transaction::text)
ORDER BY px.prepared ASC;

-- 3. 核对协调者决定日志或对端（如余额库）真实状态后，执行人工兜底提交或回滚（二选一）：
-- COMMIT PREPARED 'tx_order_42';
ROLLBACK PREPARED 'tx_order_42';
```

线上一旦发现 `pg_prepared_xacts` 里有挂起超过几分钟的僵尸事务，**绝不能为了解阻塞而不看对端状态直接批量 `ROLLBACK PREPARED`**——必须先核查协调者决策日志或对端参与者结果，确保两端动作一致后再手工 `COMMIT PREPARED` 或 `ROLLBACK PREPARED`。

## 独立练习

上文图中协调者在通知完余额库后失联，座位库发现等待 30 秒仍收不到后续指令，能否为了释放锁自行把 `'tx_order_42'` 回滚掉？线上如果不得不用 2PC，必须监控哪些核心信号？

## 参考解答

绝不能自行回滚！因为余额库可能已经收到了 `COMMIT` 指令并完成扣款，座位库单方面回滚会直接导致「钱扣了但没占座」的数据不一致。恢复只能等待协调者重启读取决定日志重发指令，或人工介入核对协调者与对端状态后手工执行 `COMMIT/ROLLBACK PREPARED`。线上必须严密监控 `pg_prepared_xacts` 中最老预备事务的存活时长（Age）、锁等待阻塞链条以及协调者可用性。对于需要等待用户支付数分钟的跨服务长流程，更适合选用下一节的 [TCC](#read/tcc) 或 [Saga](#read/saga)。

## 官方参考

- [PostgreSQL · 两阶段提交（Prepared Transactions）](https://www.postgresql.org/docs/current/two-phase.html)
