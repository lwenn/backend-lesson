---
id: heap
title: 数据页、堆表与行版本
summary: 更新订单状态后，为什么磁盘上的表没有立即缩小？
---

## 页内定位

PostgreSQL 的普通表由固定尺寸页面组成。行指针指向元组，ctid 由页号与槽位标识一个物理版本。UPDATE 产生新版本，旧版本对活跃快照可能仍然可见。

## 动手验证

```sql
CREATE TEMP TABLE demo_order AS SELECT 42 AS id,'PENDING'::text AS status;
SELECT id,ctid,xmin FROM demo_order;
UPDATE demo_order SET status='ISSUED';
SELECT id,ctid,xmin FROM demo_order;
```

## 独立练习

两次查询中的主键和 ctid 哪个稳定？能否记录 ctid 给异步任务稍后更新？

## 参考解答

业务主键不变，ctid 会变化甚至被复用。用主键定位业务对象。VACUUM 通常回收空间供表内复用，并不保证立刻把所有空闲空间还给操作系统。

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/storage-page-layout.html)
