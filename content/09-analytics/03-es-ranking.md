---
id: es-ranking
title: 相关性、过滤与排序
summary: 为什么匹配“爵士”的活动排在更便宜的演出前面？
extra: true
---

## 相关性与约束分离

BM25 结合词频、词项稀有程度和文档长度计算分数，重复出现的收益逐渐减小。城市和时间属于硬条件，放在 filter 中，避免它们参与评分。

## 动手验证

```json
{"query":{"bool":{"must":[{"match":{"title":"爵士"}}],"filter":[{"term":{"city":"上海"}},{"range":{"starts_at":{"gte":"now"}}}]}}}
```

## 独立练习

默认按相关性检索，再按开场时间显式排序，记录前十项变化。如何判断哪一种更好？

## 参考解答

为一组真实查询标注高相关结果，比较前十项的命中与排序。明确用户意图是最近开场还是主题最接近。对同分记录加入稳定次序，避免分页重复。

## 官方参考

- [www.elastic.co](https://www.elastic.co/guide/en/elasticsearch/reference/current/query-dsl-bool-query.html)
