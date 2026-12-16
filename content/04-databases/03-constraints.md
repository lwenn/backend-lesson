---
id: constraints
title: 约束与空值的三值逻辑
summary: 已经设置库存非负的 CHECK，为什么还能写入空库存？
---

## 只有 FALSE 拒绝写入

与 NULL 比较通常得到 UNKNOWN，检查约束允许 UNKNOWN。NOT NULL 负责存在性，CHECK 负责范围，外键负责引用。跨行的总库存还要依靠事务或单行聚合。

SQL 的空值表示信息缺失。数量为 0 时我们知道没有余票，数量为空时却连是否有余票都无法确定。表达式 `NULL >= 0` 的结果仍然未知。WHERE 只选中条件为真的行，CHECK 却只会拒绝条件明确为假的行，二者面对未知结果时行为不同。

## 动手验证

```sql
CREATE TEMP TABLE demo_stock(qty int CHECK(qty>=0));
INSERT INTO demo_stock VALUES(NULL),(0);
SELECT qty,qty>=0 AS valid FROM demo_stock;
```

先查看 valid 一列，注意 psql 通常把 NULL 显示为空白。用 `SELECT count(*),count(qty) FROM demo_stock` 对照两行记录和一个已知数量。再执行 `SELECT * FROM demo_stock WHERE qty IS NULL` 找到需处理的行。用等号与 NULL 比较无法筛出它。

再单独执行 `INSERT INTO demo_stock VALUES(-1)`。这次表达式明确为假，数据库会拒绝写入。把空值、0 和负数三个结果放在一起，就能判断库存列还缺少哪条约束。

## 独立练习

给已含空值的列加 NOT NULL 前要做什么？为什么不能随手回填零？

## 参考解答

先按业务来源恢复真实数量，无法判定的记录隔离核对，再添加约束并验证。零代表明确售罄，未知库存与售罄在交易和报表中含义不同。

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/ddl-constraints.html)
