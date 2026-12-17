---
id: n-plus-one
title: 关联加载与 N+1 查询
summary: 一页 50 个订单，每个订单再查一次场次信息，数据库为何瞬间繁忙？
---

## 往返次数随页长增长

在列表接口里，如果先用 1 条 SQL 查出 50 笔订单，随后在 Go 的 `for` 循环里根据每笔订单的 `event_id` 逐一查询场次名称，就触发了经典的 **N+1 查询问题**：总计发出 `1 + 50 = 51` 次数据库请求。

假设单次数据库网络往返耗时 `2ms`，光是串行通信就要耗费 `102ms`；如果这 50 笔订单其实只来自 3 个热门场次，数据库还被白白重复查了 47 次。

```text N+1 逐条查询 vs IN 批量预加载 vs JOIN 一次取回
N+1 循环:  1 次查 orders(50行) + 50 次 SELECT events WHERE id=?   ==> 51 次 RTT
Preload:   1 次查 orders(50行) + 1 次 SELECT events WHERE id IN (去重3个) ==> 2 次 RTT
JOIN:      1 次 SELECT o.*, e.title FROM orders JOIN events ...   ==> 1 次 RTT
```

## 动手验证：自包含 SQL 与 GORM Preload vs Joins 对比

下面这条 SQL 完全自包含，直接在任意 PostgreSQL 会话中运行，用 `WITH` 模拟场次与订单数据：先用 `page` CTE 固定一页订单，再一次性关联场次名称，不会改动任何表。

```sql 自包含 CTE · 避免 N+1 的分页关联查询
WITH demo_events(id, title) AS (
    VALUES (1, 'Go Live 北京站'), (2, '架构师沙龙')
),
demo_orders(id, user_id, event_id) AS (
    VALUES (101, 7, 1), (102, 7, 2), (103, 7, 1), (104, 8, 1)
),
page AS (
    SELECT id, event_id
    FROM demo_orders
    WHERE user_id = 7
    ORDER BY id DESC
    LIMIT 50
)
SELECT p.id AS order_id, e.title
FROM page p
JOIN demo_events e ON e.id = p.event_id
ORDER BY p.id DESC;
```

在 Go 中使用 GORM 时，有两种常见消除 N+1 的写法，适用关系截然不同：

```go internal/repository/order_preload.go
// 方式 A：Preload（2 条 SQL：先查 orders，再 WHERE id IN (...) 批量查 events）
// 适合一对多（如订单 -> 多条出票日志），不会把父行数量放大，LIMIT 50 准确
var ordersWithPreload []Order
db.Preload("Event").
    Where("user_id = ?", userID).
    Order("id DESC").
    Limit(50).
    Find(&ordersWithPreload)

// 方式 B：Joins（1 条 SQL：LEFT JOIN 一次查回）
// 适合多对一 / 一对一（每个订单只对应 1 个场次），且支持按关联表字段过滤排序
var ordersWithJoin []Order
db.Joins("Event").
    Where("orders.user_id = ?", userID).
    Order("orders.id DESC").
    Limit(50).
    Find(&ordersWithJoin)
```

需要特别注意两点：一是对**一对多**关联（例如 1 张订单对应 5 条出票日志），如果直接 `JOIN` 再加 `LIMIT 50`，SQL 会在展开后的子表行上截断，导致实际只返回十几张订单，此时必须像上面的 `page` CTE 或 `Preload` 一样“先分页父表，再批量取子表”；二是 `Preload` 发出的两条 SQL 处于不同语句快照，若用于财务对账需放进同一个 `REPEATABLE READ` 只读事务里。

## 独立练习

打开 GORM SQL 日志后，如何编写单元测试验证某个列表接口确实没有隐藏的 N+1 问题？为什么不能只用 1 条测试订单的数据跑通就认为没问题？

## 参考解答

只构造 1 笔订单时，N+1 发出 2 条 SQL，而 `Preload` 同样发出 2 条 SQL，根本看不出区别。测试时必须对比“1 笔订单”与“20 笔订单（对应多个不同场次）”两种样本下的 SQL 执行总条数：无 N+1 的实现条数应保持恒定（如 1 条或 2 条），而不是随着数据量线性暴涨到 21 条。

## 官方参考

- [GORM · 关联预加载 Preload 与 Joins](https://gorm.io/docs/preload.html)
- [PostgreSQL · WITH 子句与 CTE 查询](https://www.postgresql.org/docs/current/queries-with.html)
