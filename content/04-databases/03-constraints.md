---
id: constraints
title: 约束与空值的三值逻辑
summary: 已经设置库存非负的 CHECK，为什么还能写入空库存？
---

## 只有 FALSE 拒绝写入：SQL 的三值逻辑

在 Go 等编程语言里，布尔值只有 `true` 和 `false` 两种状态；但在 SQL 中，`NULL` 代表“信息缺失或未知（UNKNOWN）”，而非 `0` 或空字符串。库存为 `0` 表示确定售罄，库存为 `NULL` 则表示连有没有票都不知道。

只要比较表达式里出现了 `NULL`（例如 `NULL >= 0` 或 `NULL = NULL`），求值结果就既不是真也不是假，而是第三种值 `UNKNOWN`。三值逻辑下的 `AND`、`OR`、`NOT` 真值表如下：

| 逻辑运算 | 左值 `TRUE` | 左值 `FALSE` | 左值 `UNKNOWN` |
| --- | --- | --- | --- |
| `AND TRUE` | `TRUE` | `FALSE` | `UNKNOWN` |
| `AND FALSE` | `FALSE` | `FALSE` | `FALSE` |
| `AND UNKNOWN` | `UNKNOWN` | `FALSE` | `UNKNOWN` |
| `OR TRUE` | `TRUE` | `TRUE` | `TRUE` |
| `OR FALSE` | `TRUE` | `FALSE` | `UNKNOWN` |
| `OR UNKNOWN` | `TRUE` | `UNKNOWN` | `UNKNOWN` |
| `NOT`（取反） | `FALSE` | `TRUE` | `UNKNOWN` |

理解三值逻辑后，就能看清为什么 `CHECK (qty >= 0)` 拦不住 `NULL`——因为 `WHERE` 与 `CHECK` 对 `UNKNOWN` 的态度完全相反：

```text WHERE 与 CHECK 对 UNKNOWN 的行为差异
表达式: qty >= 0  (当 qty 为 NULL 时，结果 = UNKNOWN)
  ├── WHERE qty >= 0  : 只放行 TRUE ──▶ 拒绝 FALSE 与 UNKNOWN（查不到 NULL 行）
  └── CHECK (qty >= 0): 只拒绝 FALSE ──▶ 放行 TRUE 与 UNKNOWN（允许写入 NULL！）
```

因此，数据库约束各司其职：`NOT NULL` 管“必须有值”，`CHECK` 管“有值时必须在合法范围”，`FOREIGN KEY` 管“引用的父记录存在”；至于跨行总库存守恒，则要靠事务与原子条件更新保证。

## 动手验证

在 PostgreSQL 会话中运行下面临时表实验，观察空值、`0` 与负数的行为差异：

```sql 验证 CHECK 与 NULL 的行为
CREATE TEMP TABLE demo_stock(qty int CHECK (qty >= 0));
INSERT INTO demo_stock VALUES (NULL), (0);

SELECT qty, qty >= 0 AS valid FROM demo_stock;
SELECT count(*) AS total_rows, count(qty) AS non_null_rows FROM demo_stock;
SELECT * FROM demo_stock WHERE qty IS NULL;
```

首先会看到 `NULL` 和 `0` 都成功写入（`psql` 默认把 `NULL` 显示为空白），`valid` 列分别为空白与 `t`；接着 `count(*)` 返回 `2` 而 `count(qty)` 返回 `1`；`WHERE qty = NULL` 查不到任何行，必须写 `IS NULL`。

最后尝试写入明确为假的值：

```sql 触发 CHECK 约束拒绝
INSERT INTO demo_stock VALUES (-1);
```

此时 `-1 >= 0` 求值为 `FALSE`，数据库立刻报错 `new row for relation "demo_stock" violates check constraint` 并拒绝写入。

## 独立练习

如果线上某张历史表的库存列已经包含 `NULL`，在加上 `NOT NULL` 约束前应该先做什么？为什么不能为了图省事直接执行 `UPDATE ... SET qty = 0 WHERE qty IS NULL`？

## 参考解答

应先根据上游订单或场次配置核实真实余票并回填，无法自动判定的脏数据需隔离人工核对；在老版本 PostgreSQL 中大表直接加 `NOT NULL` 还会触发全表扫描锁表，可先加 `CHECK (qty IS NOT NULL) NOT VALID` 再 `VALIDATE CONSTRAINT`（PG 12+ 可借此无重锁替代或分步完成）。绝不能随手回填 `0`，因为业务上“未知库存”与“明确售罄”对超卖核对和运营补货含义完全不同。

## 官方参考

- [PostgreSQL · 约束与检查条件](https://www.postgresql.org/docs/current/ddl-constraints.html)
