---
id: heap
title: 数据页、堆表与行版本
summary: 更新订单状态后，为什么磁盘上的表没有立即缩小？
---

## 页内定位

查询 `WHERE id=42` 时，索引可以先找到对应行版本的位置。PostgreSQL 通常以 8 KiB 的页为单位把数据读入共享缓冲区。页内有一组槽位，记录元组在本页中的位置。索引只需要指向页和槽位，页内整理空间时可以调整槽位指向的偏移量。

PostgreSQL 的普通表由固定尺寸页面组成。行指针指向元组，ctid 由页号与槽位标识一个物理版本。UPDATE 产生新版本，旧版本对活跃快照可能仍然可见。

## 动手验证

```sql
CREATE TEMP TABLE demo_order AS SELECT 42 AS id,'PENDING'::text AS status;
SELECT id,ctid,xmin FROM demo_order;
UPDATE demo_order SET status='ISSUED';
SELECT id,ctid,xmin FROM demo_order;
```

按默认自动提交模式逐条执行。状态更新后，业务主键保持不变，ctid 通常变化，xmin 指向创建新版本的事务。若在同一事务内初始化再更新，两个版本的 xmin 也可能相同。旧快照仍需读取旧版本，待没有读者需要它时才可回收。跨请求定位订单要使用稳定主键。

## 独立练习

两次查询中的主键和 ctid 哪个稳定？能否记录 ctid 给异步任务稍后更新？

## 参考解答

业务主键不变，ctid 会变化甚至被复用。用主键定位业务对象。VACUUM 通常回收空间供表内复用，并不保证立刻把所有空闲空间还给操作系统。

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/storage-page-layout.html)
