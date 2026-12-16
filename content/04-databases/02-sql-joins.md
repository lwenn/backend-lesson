---
id: sql-joins
title: 连接查询与空结果
summary: 运营想看到所有场次，包括尚未售票的场次。
---

## 先读懂一条查询的输入和输出

本节使用 PostgreSQL。可以回到[本地环境](#read/0.2)只启动数据库，然后在终端运行 `docker exec -it goticket-pg psql -U goticket -d goticket`。下面每个 WITH 都只定义本条语句使用的数据，不会改动项目表。

一张 orders 表通常每行代表一笔订单。id 区分订单，event_id 指向所属场次的主键，同一个场次可以有多笔订单。统计前先说清楚目标结果的每一行代表什么。若要每个场次一行，就按场次分组。

```sql
WITH orders(id,event_id,status) AS (
  VALUES (7,1,'ISSUED'), (8,1,'PENDING'), (9,3,'CANCELLED')
)
SELECT event_id, count(*) AS reserved
FROM orders
WHERE status IN ('PENDING','ISSUED')
GROUP BY event_id
HAVING count(*) >= 1
ORDER BY event_id;
```

按逻辑顺序推演。FROM 提供三行，WHERE 去掉取消的订单，GROUP BY 把剩余两行归到场次 1，HAVING 决定保留哪些分组，SELECT 输出场次 1 和计数 2。没有订单的场次从未进入输入，调整 HAVING 也不会让它出现。下面改用场次表作为起点。

## 先决定保留哪一边

LEFT JOIN 先匹配，右边没有符合条件的行时补 NULL。对右表做 WHERE 筛选会把这批补出来的行再次过滤。count(*) 统计结果行，count(o.id) 只统计非空订单。

读连接条件时先固定左侧的一行。对场次 1，右侧有一条已出票订单，连接结果保留真实订单号。场次 2 没有匹配项，仍保留左侧的场次编号，右侧所有订单列都为空。这条补出的行会参与分组，因此计数用哪一列直接决定报表数字。

## 动手验证

```sql
WITH events(id) AS (VALUES(1),(2)), orders(id,event_id,status) AS (VALUES(7,1,'ISSUED'))
SELECT e.id,count(*),count(o.id) FROM events e
LEFT JOIN orders o ON e.id=o.event_id AND o.status='ISSUED'
GROUP BY e.id ORDER BY e.id;
```

再向第二个 VALUES 加一条场次 2 的 PENDING 订单。即使右表里有相同场次号，状态条件仍使它无法匹配。将状态条件移动到 WHERE 后，过滤会发生在连接结果上。比较两张报表能否区分“没有已出票订单”和“场次根本不存在”。

## 独立练习

写出场次 2 的两种计数。再把状态条件移入 WHERE，比对结果。

## 参考解答

场次 2 返回 1 和 0。条件移到 WHERE 后这行消失。如果每单对应多条通知记录，继续连接还会放大计数，应先把通知聚合到每单一行。

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/queries-table-expressions.html)
