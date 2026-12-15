---
id: plans
title: EXPLAIN 中的估算、循环与缓冲
summary: 一个节点显示 0.2ms，为什么整次查询却用了两秒？
---

## 按循环解释平均值

EXPLAIN ANALYZE 的实际行数和耗时通常是每次循环的平均值。嵌套循环中内层执行一万次就能放大小开销。上层时间包含子节点，直接把整棵树相加会重复计费。

## 动手验证

```sql
EXPLAIN (ANALYZE,BUFFERS)
SELECT x.id FROM generate_series(1,10000) AS x(id) WHERE x.id<10;
```

## 独立练习

预期输出 9 行。找出 Rows Removed by Filter，再比较估计值。真实订单表中 user_id 分布高度偏斜时如何继续？

## 参考解答

过滤掉 9991 行。查看最新 ANALYZE 时间和常见值统计，对热门与冷门用户分别抓计划。ANALYZE 选项会真正执行语句，练习只针对本地只读查询。

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/using-explain.html)
