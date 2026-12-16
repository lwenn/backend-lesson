---
id: n-plus-one
title: 关联加载与 N+1 查询
summary: 一页 50 个订单，每个订单再查一次场次信息，数据库为何瞬间繁忙？
---

## 往返次数随页长增长

先查订单再逐个查外键产生 51 次查询。可以用 JOIN 一次取得，或收集并去重场次 ID 后用一次 IN 批量加载。在一对多关系里 JOIN 还会放大父行。

假设每次数据库往返 2ms，业务按顺序取 50 张订单和各自的场次，单是往返就要约 102ms。如果这 50 张订单只来自 3 个场次，还重复读取了大量数据。先提取不同的场次编号，再按编号批量查一次，应用中用映射把结果拼回每张订单。

## 动手验证

```sql
WITH page AS (SELECT id,event_id FROM orders WHERE user_id=$1 ORDER BY id DESC LIMIT 50)
SELECT p.id,e.title FROM page p JOIN events e ON e.id=p.event_id ORDER BY p.id DESC;
```

先用[项目表](#read/2.5)准备有订单的用户，把 $1 换成该用户编号。page 先固定订单集合，再按场次主键关联。这里每张订单只对应一条场次，连接不会增加订单数。若预加载使用第二条查询，两条语句之间数据可能已变化，涉及结算时还需选择合适的快照。

## 独立练习

如果改成订单及多条出票日志，为什么应先分页订单再取日志？如何用 GORM 验证 Preload 的效果？

## 参考解答

直接在展开后的行上 LIMIT 会截断订单或漏掉部分日志。先固定父项，再查子项。打开测试日志，对 1 单和 50 单分别统计 SQL 条数，避免把预加载误判成一次 JOIN。

## 官方参考

- [gorm.io](https://gorm.io/docs/preload.html)
