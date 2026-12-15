---
id: n-plus-one
title: 关联加载与 N+1 查询
summary: 一页 50 个订单，每个订单再查一次场次信息，数据库为何瞬间繁忙？
---

## 往返次数随页长增长

先查订单再逐个查外键产生 51 次查询。可以用 JOIN 一次取得，或收集并去重场次 ID 后用一次 IN 批量加载。在一对多关系里 JOIN 还会放大父行。

## 动手验证

```sql
WITH page AS (SELECT id,event_id FROM orders WHERE user_id=$1 ORDER BY id DESC LIMIT 50)
SELECT p.id,e.title FROM page p JOIN events e ON e.id=p.event_id ORDER BY p.id DESC;
```

## 独立练习

如果改成订单及多条出票日志，为什么应先分页订单再取日志？如何用 GORM 验证 Preload 的效果？

## 参考解答

直接在展开后的行上 LIMIT 会截断订单或漏掉部分日志。先固定父项，再查子项。打开测试日志，对 1 单和 50 单分别统计 SQL 条数，避免把预加载误判成一次 JOIN。

## 官方参考

- [gorm.io](https://gorm.io/docs/preload.html)
