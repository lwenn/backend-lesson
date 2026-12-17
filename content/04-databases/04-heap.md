---
id: heap
title: 数据页、堆表与行版本
summary: 更新订单状态后，为什么磁盘上的表没有立即缩小？
---

## 8 KiB 数据页与页内定位

PostgreSQL 的普通表称为堆表（Heap），数据按固定 `8 KiB` 的页（Page）读入 Shared Buffers 内存缓冲池。执行 `SELECT * FROM orders WHERE id = 42` 时，索引并不直接保存元组在页内的字节偏移，而是指向逻辑定位符 `ctid`——即 `(页号, 槽位号)`。

```text PostgreSQL 8 KiB 数据页（Heap Page）物理布局
+-------------------------------------------------------------------+
| PageHeaderData (24B: 最新 LSN、校验和、pd_lower、pd_upper 等)        |
+-------------------------------------------------------------------+
| ItemIdData / Line Pointers (行指针数组, 每项 4B, 向高地址增长)       |
|   [1] -> off:8100   [2] -> off:7980   [3] -> off:7860             |
+-------------------------------------------------------------------+
|                     Free Space (空闲空间)                          |
|           pd_lower --->                 <--- pd_upper             |
+-------------------------------------------------------------------+
|                         ...  <- Tuple #3 <- Tuple #2 (新版本)      |
| <- Tuple #1 (xmin=100, xmax=102, status='PENDING') [旧版本待回收]   |
+-------------------------------------------------------------------+
```

采用“Line Pointer 间接寻址”的好处在于：当页内清理碎片、移动元组字节位置时，只需修改对应槽位里记录的偏移量，页外的所有 B+ 树索引完全不需要跟着改写。

## MVCC 更新机制与 VACUUM 回收

PostgreSQL 的多版本并发控制（MVCC）不会在原位置覆盖改写数据。每次 `UPDATE` 实质上是把旧元组标记失效（写入删除事务号 `xmax`），再往空闲空间追加一条新元组（写入创建事务号 `xmin`）：

```text MVCC UPDATE 与旧版本生命周期
初始状态: Tuple#1 (xmin=100, xmax=0,   status='PENDING')   ctid=(0,1)
执行更新: Tuple#1 (xmin=100, xmax=102, status='PENDING')   ctid=(0,1)  <-- 旧快照仍可见
    +     Tuple#2 (xmin=102, xmax=0,   status='ISSUED')    ctid=(0,2)  <-- 新版本产生
事务结束且无活跃快照需要 Tuple#1 ──▶ VACUUM 将 (0,1) 标记为可复用空闲空间（文件大小未必立即缩小）
```

这就是更新或删除数据后磁盘文件没有立即变小的原因：旧版本必须留给仍在运行的老快照读取；当所有需要它的老事务都结束后，`autovacuum` 会把这些“死元组（Dead Tuples）”标记为页内可复用空间，但不会轻易把文件截断归还操作系统（只有 `VACUUM FULL` 会重写整张表并持有排他重锁）。

## 动手验证

在 PostgreSQL 会话中按自动提交模式逐条执行下面 SQL，观察行版本的物理变化：

```sql 观察 ctid 与 xmin 变化
CREATE TEMP TABLE demo_order AS SELECT 42 AS id, 'PENDING'::text AS status;
SELECT id, ctid, xmin, xmax FROM demo_order;

UPDATE demo_order SET status = 'ISSUED';
SELECT id, ctid, xmin, xmax FROM demo_order;
```

你会看到业务主键 `id` 始终是 `42`，但更新后的 `ctid` 从 `(0,1)` 变成了 `(0,2)`，`xmin` 也推进到了新的事务编号。如果在同一个显式 `BEGIN ... COMMIT` 事务块内建表并更新，两次 `xmin` 可能相同，但 `ctid` 依然会向前推进。

## 独立练习

两次查询中业务主键 `id` 和物理地址 `ctid` 哪个是稳定的？能否把查询出来的 `ctid` 塞进异步队列，稍后用来定位并更新订单？

## 参考解答

只有业务主键是稳定的，`ctid` 会在每次 `UPDATE` 时改变，还可能在 `VACUUM` 回收旧槽位后被另一笔完全无关的新订单复用。跨请求或异步任务必须使用业务主键定位记录，切勿依赖物理 `ctid`。

## 官方参考

- [PostgreSQL · 数据库页物理布局](https://www.postgresql.org/docs/current/storage-page-layout.html)
- [PostgreSQL · 日常 VACUUM 维护](https://www.postgresql.org/docs/current/routine-vacuuming.html)
