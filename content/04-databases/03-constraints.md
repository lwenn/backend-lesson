---
id: constraints
title: 约束与空值的三值逻辑
summary: 已经设置库存非负的 CHECK，为什么还能写入空库存？
---

## 只有 FALSE 拒绝写入

与 NULL 比较通常得到 UNKNOWN，检查约束允许 UNKNOWN。NOT NULL 负责存在性，CHECK 负责范围，外键负责引用。跨行的总库存还要依靠事务或单行聚合。

## 动手验证

```sql
CREATE TEMP TABLE demo_stock(qty int CHECK(qty>=0));
INSERT INTO demo_stock VALUES(NULL),(0);
SELECT qty,qty>=0 AS valid FROM demo_stock;
```

## 独立练习

给已含空值的列加 NOT NULL 前要做什么？为什么不能随手回填零？

## 参考解答

先按业务来源恢复真实数量，无法判定的记录隔离核对，再添加约束并验证。零代表明确售罄，未知库存与售罄在交易和报表中含义不同。

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/ddl-constraints.html)
