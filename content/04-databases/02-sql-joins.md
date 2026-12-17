---
id: sql-joins
title: 连接查询与空结果
summary: 运营想看到所有场次，包括尚未售票的场次。
---

## 先读懂一条查询的输入和输出

在 PostgreSQL 中做聚合统计前，先搞清楚一条 SQL 的逻辑执行顺序：`FROM / JOIN` 先拼出候选行，`WHERE` 逐行过滤，`GROUP BY` 分组聚合，`HAVING` 筛选分组，最后由 `SELECT` 与 `ORDER BY` 产出结果。如果一开始直接从 `orders` 表查询，尚未开售的场次压根不在输入集里，怎么改 `HAVING` 也不会出现在报表上。

可以使用[本地环境](#read/0.2)中的 PostgreSQL 容器运行本节示例（`docker exec -it goticket-pg psql -U goticket -d goticket`）。下面语句使用 `WITH` 构造临时输入，不会修改项目表：

```sql 逻辑顺序推演 · CTE 示例
WITH orders(id, event_id, status) AS (
  VALUES (7, 1, 'ISSUED'), (8, 1, 'PENDING'), (9, 3, 'CANCELLED')
)
SELECT event_id, count(*) AS reserved
FROM orders
WHERE status IN ('PENDING', 'ISSUED')
GROUP BY event_id
HAVING count(*) >= 1
ORDER BY event_id;
```

推演执行流程：`FROM` 提供 3 行，`WHERE` 剔除编号 9 的取消单，`GROUP BY` 将剩余 2 行归为 `event_id = 1` 这一组，`HAVING` 放行，最终只输出 `(1, 2)`。要保留零售票场次，必须以 `events` 表作为连接起点。

## 四种 JOIN 结果对照与 ON / WHERE 的陷阱

假设左表 `events` 有 `{1, 2}` 两场演出，右表 `orders` 有 `(id=7, event_id=1)` 与 `(id=9, event_id=3)` 两笔订单，四种连接产出的行集合截然不同：

| 连接类型 | 匹配规则 | 产出示例 `(e.id, o.id)` | 典型用途 |
| --- | --- | --- | --- |
| `INNER JOIN` | 仅保留两边都能匹配的行 | `(1, 7)` | 查询已产生有效订单的场次 |
| `LEFT JOIN` | 保留左表全部行，右表无匹配补 `NULL` | `(1, 7)`, `(2, NULL)` | 统计所有场次，含零销量场次 |
| `RIGHT JOIN` | 保留右表全部行，左表无匹配补 `NULL` | `(1, 7)`, `(NULL, 9)` | 较少使用，通常改写为调换表序的 `LEFT JOIN` |
| `FULL JOIN` | 两侧不匹配的行均保留并补 `NULL` | `(1, 7)`, `(2, NULL)`, `(NULL, 9)` | 双方账目对账，排查孤立数据 |

使用 `LEFT JOIN` 时最常见的错误，是把右表的过滤条件写进 `WHERE`：

```text ON 条件与 WHERE 条件的过滤时机差异
LEFT JOIN 先执行 ON 匹配:
  events(2) ──[ON 匹配不到已出票]──▶ 补出 (e.id=2, o.id=NULL, o.status=NULL)
                                          │
  若条件写在 ON: 保留这行，count(o.id) = 0 ◀┘
  若条件写在 WHERE o.status = 'ISSUED': NULL = 'ISSUED' 不为真，整行被过滤消失！
```

同时还要注意聚合函数差异：`count(*)` 统计的是分组里的总行数（右表补出来的 `NULL` 行也会算作 1），而 `count(o.id)` 只统计非 `NULL` 的订单号，这才是场次的真实售出数量。

## 动手验证

运行下面查询，分别观察 `count(*)` 与 `count(o.id)` 的输出：

```sql 验证 LEFT JOIN 计数差异
WITH events(id) AS (VALUES (1), (2)),
     orders(id, event_id, status) AS (VALUES (7, 1, 'ISSUED'), (8, 2, 'PENDING'))
SELECT e.id,
       count(*)    AS joined_rows,
       count(o.id) AS issued_count
FROM events e
LEFT JOIN orders o
  ON e.id = o.event_id AND o.status = 'ISSUED'
GROUP BY e.id
ORDER BY e.id;
```

输出会得到场次 `1` 为 `(1, 1, 1)`，场次 `2` 为 `(2, 1, 0)`：虽然场次 `2` 有一笔 `PENDING` 订单，但因不满足 `ON` 里的状态条件，右表列仍补为 `NULL`，`count(o.id)` 准确给出 `0`。接着把 `AND o.status = 'ISSUED'` 移到 `WHERE o.status = 'ISSUED'` 再跑一次，就会发现场次 `2` 整行消失。

## 独立练习

1. 如果一场演出有 1 张订单，但该订单关联了 3 条通知日志（`notifications`），直接把三张表连在一起 `count(o.id)` 会出现什么问题？
2. 怎样改写 SQL 才能既查出所有场次订单数，又附带每场通知总数？

## 参考解答

1. `LEFT JOIN` 通知表会把订单行放大成 3 行，`count(o.id)` 会把同一张订单重复数 3 次（除非用 `count(DISTINCT o.id)`，但仍可能干扰金额 `SUM`）。
2. 先在子查询或 CTE 中分别按外键聚合（先算出每场 `orders` 数、再单独算出每场 `notifications` 数），最后把聚合结果通过 `event_id` 连接起来，彻底避免行乘法放大。

## 官方参考

- [PostgreSQL · 表表达式与连接查询](https://www.postgresql.org/docs/current/queries-table-expressions.html)
