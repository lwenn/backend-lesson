---
id: es-ranking
title: 相关性、过滤与排序
summary: 为什么匹配“爵士”的活动排在更便宜的演出前面？
extra: true
---

## 相关性与约束分离

买家搜索“上海尚未开演的爵士演出”时，包含两类性质完全不同的条件：

- **相关性条件（Query 上下文）**：标题里“爵士”出现越集中、越匹配，说明越贴合搜索意图，应该计算相关性分数 `_score` 并靠前展示。
- **硬性约束（Filter 上下文）**：城市必须是“上海”、开演时间必须大于当前时间。这类条件只有“是/否”之分，不应给某条演出额外加分，放在 `filter` 中还能跳过算分并利用底层 Bitset Cache 缓存。

相关性默认使用 **BM25** 算法算分，它主要权衡三个因素：词项在当前标题中出现的频率（TF，存在收益递减，重复堆砌同一词不会无限涨分）、词项在整个索引里的稀有程度（IDF，常见词区分度低，稀有词加分高），以及字段长度归一化（短标题精确命中往往比长标题里夹带一词得分更高）。

## Bool 复合查询的四个子句

在 Elasticsearch 的 `bool` 查询中，不同子句决定了“是否必须匹配”以及“是否计算分数”：

| 子句 | 逻辑含义 | 所在上下文 | 是否计算 `_score` | 能否命中 Filter Cache |
| --- | --- | --- | --- | --- |
| `must` | 必须满足（AND） | Query | 是（累加得分） | 否 |
| `should` | 应该满足（OR，提高相关性） | Query | 是（命中越多分越高） | 否 |
| `filter` | 必须满足（AND） | Filter | 否（固定不贡献分数） | 是 |
| `must_not` | 必须不满足（NOT） | Filter | 否（固定不贡献分数） | 是 |

## 动手验证：准备样本与对比 query/filter

为了能直接在本地看到评分差异、硬条件过滤与排序结果，先向 `demo-shows-v1` 批量导入几条带未来 `starts_at` 时间戳的样本（注意 `_bulk` 请求体每条 JSON 占一行，末尾需保留换行）：

```text Kibana Dev Tools · 批量导入测试文档
POST demo-shows-v1/_bulk?refresh=wait_for
{"index":{"_id":"101"}}
{"title":"上海爵士专场：爵士钢琴之夜","city":"上海","price_cents":28000,"starts_at":"2099-06-01T19:30:00Z"}
{"index":{"_id":"102"}}
{"title":"夏夜爵士露天音乐节与复古市集巡演","city":"上海","price_cents":12000,"starts_at":"2099-06-02T19:30:00Z"}
{"index":{"_id":"103"}}
{"title":"北京爵士摇摆舞会","city":"北京","price_cents":9900,"starts_at":"2099-06-03T19:30:00Z"}
{"index":{"_id":"104"}}
{"title":"上海历史爵士回顾展（已结束）","city":"上海","price_cents":5000,"starts_at":"2020-01-01T19:30:00Z"}
```

导入后执行下面的 `bool` 查询：只有文档 `101` 和 `102` 同时满足“上海”与“未来开演”；`103` 被城市排除，`104` 被时间范围排除，而第 2 课导入的 `1` 和 `2` 即使也在上海，因为标题不含“爵士”或时间早于 `now` 同样不会入选。

```json Kibana Dev Tools · 相关性与过滤分离查询
GET demo-shows-v1/_search
{
  "query": {
    "bool": {
      "must": [
        {
          "match": {
            "title": "爵士"
          }
        }
      ],
      "filter": [
        {
          "term": {
            "city": "上海"
          }
        },
        {
          "range": {
            "starts_at": {
              "gte": "now"
            }
          }
        }
      ]
    }
  }
}
```

观察返回结果中的 `_score`：文档 `101` 的标题更短且两次匹配相关词项，因此得分高于更长的文档 `102`，哪怕 `102` 的票价更便宜。如果在查询顶层加上 `"sort": [{"price_cents": "asc"}]`，默认会按价格排序并把 `_score` 置为 `null`。若想把 `match` 挪进 `filter` 观察，会发现两条命中依然存在，但 `_score` 全变为 `0.0`，验证了 `filter` 只筛不算分的语义。

## 独立练习

先按默认相关性排序检索前 10 条，再显式加上 `"sort": [{"starts_at": "asc"}, {"_id": "asc"}]` 按开演时间排序，记录顺序变化。线上场景下如何评估“相关性排序”和“业务字段排序”哪一种更好？

## 参考解答

按相关性排序会把标题最贴近查询词的场次放在前面；显式指定 `sort` 后，则会严格按开场时间从早到晚输出，加入 `_id` 作为次级排序键可以保证同一时间开场的演出顺序稳定，防止翻页时出现重复或遗漏。评估优劣需准备一组真实搜索词并标注高相关场次，对比前 10 条的点击率、下单转化率与 NDCG 等指标，区分用户当下是“按主题找演出”还是“按周末时间捡漏”。

## 官方参考

- [Elasticsearch · Bool 复合查询](https://www.elastic.co/guide/en/elasticsearch/reference/current/query-dsl-bool-query.html)
- [Elasticsearch · BM25 相关性算分](https://www.elastic.co/guide/en/elasticsearch/reference/current/index-modules-similarity.html)
