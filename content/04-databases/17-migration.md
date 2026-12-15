---
id: migration
title: 兼容滚动发布的表结构迁移
summary: 订单新增币种，升级期间仍有旧实例在写订单。
---

## 扩展、迁移、收缩

先加允许为空的列，让新旧程序都能工作。新版本开始写入后，小批量回填旧记录，读侧保留回退规则。确认旧写入者退出且不再出现空值，再增加约束。

## 动手验证

```sql
ALTER TABLE orders ADD COLUMN currency text;
-- 仅在能确认历史订单全部以人民币计价的练习库中执行
UPDATE orders SET currency='CNY' WHERE id BETWEEN 1 AND 1000 AND currency IS NULL;
```

## 独立练习

为什么先回填再启用新程序会漏数据？回滚应用时是否要立即删除新列？

## 参考解答

回填期间旧进程还会插入空值，需按主键分批并做最终复查。先回滚应用，保留兼容列供排错和再次发布。DDL 本身也可能等待重锁，设置可接受的锁等待预算。

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/ddl-alter.html)
