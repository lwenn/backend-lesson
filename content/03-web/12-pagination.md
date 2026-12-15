---
id: pagination
title: 游标分页与稳定排序
summary: 买家翻页时刚好又下一单，第二页为何出现上一页的记录？
---

## 偏移量依赖集合位置

按最新时间倒序时，新插入项会推移后续位置。使用不可变时间加唯一 ID 构成全序，把最后一行的二元组作为下一页边界，配合相同排序方向的联合索引。

## 动手验证

```sql
SELECT id,created_at FROM orders
WHERE user_id = $1 AND (created_at,id) < ($2,$3)
ORDER BY created_at DESC,id DESC LIMIT 21;
```

## 独立练习

页面显示 20 项，查询 21 项。用第几项生成下一页游标？只用时间列会怎样？

## 参考解答

第 21 项只用于判断还有下一页，游标取第 20 项。同一时间的其他订单可能因严格小于条件被跳过，所以补充唯一 ID。每页仍需按当前身份限制查询。

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/queries-limit.html)
