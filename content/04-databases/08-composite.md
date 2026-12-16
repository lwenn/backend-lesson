---
id: composite
title: 联合索引的列顺序
summary: 每个用户最近的待出票订单应该用哪几个索引列？
---

## 等值前缀与有序后缀

固定用户和状态后，再按时间及 ID 排序，可以连续读取一段有序记录。若不限制状态，按状态分组的索引无法天然形成全局时间序。索引也会增加更新成本。

设一个用户只有三张订单，待出票时间为 10 点和 8 点，已出票时间为 9 点。若索引先按状态再按时间排列，直接依次读完状态分组可能得到 10 点、8 点、9 点。去掉状态过滤后，就需要额外排序或选择以用户和时间开头的另一条索引。

## 动手验证

```sql
-- 在抢票实战 001 初始化的订单表上对比建索引前后的计划
CREATE INDEX orders_pending_feed ON orders(user_id,created_at DESC,id DESC) WHERE status='PENDING';
EXPLAIN SELECT id FROM orders WHERE user_id=7 AND status='PENDING' ORDER BY created_at DESC,id DESC LIMIT 20;
```

使用[抢票表结构](#read/2.5)的练习库。先只运行 EXPLAIN 作基线，再创建部分索引、更新统计信息并复测。这里索引只保存待出票行，查询条件需要能推出这个限制。订单变成已出票时，数据库还要维护索引的成员变化。样本太少时选择顺序扫描也合理。

## 独立练习

已出票订单占 99%，为什么这个部分索引可能很小？把状态改成未知参数后仍能保证使用吗？

## 参考解答

只索引符合谓词的少量行。通用参数化计划未必能证明参数必然满足谓词。检查实际执行计划，同时保留支持历史订单查询的访问路径。

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/indexes-partial.html)
