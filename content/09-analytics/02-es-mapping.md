---
id: es-mapping
title: 字段映射与精确筛选
summary: 同一场演出既要按标题搜索，又要按城市统计。
extra: true
---

## 把检索目的写进字段类型

`text` 分词后进入倒排索引，适合模糊与全文搜索；`keyword` 不分词、保留完整原始字符串，默认开启 `doc_values` 列式正排存储，用于精确筛选、排序与聚合；日期和金额使用 `date` 与整数类型，便于范围过滤与数值比较。

假设演出的 `title` 为 `"Go Live"`，业务上既希望买家搜 `"live"` 时能召回，又希望运营统计时整个 `"Go Live"` 作为一个完整标题聚合计数。可以在映射里给同一个字段定义多字段（`fields`）：写入文档时只需传一次 `title`，Elasticsearch 会自动生成分词后的 `title` 和保留原文的 `title.raw`。

## 动手验证：text 倒排 vs keyword 列存

下面这份 Mapping 为演出索引定义了四种典型字段语义，在 Kibana Dev Tools 中提交即可创建结构清晰的 `demo-shows-v1` 索引：

```json Kibana Dev Tools · 创建索引映射
PUT demo-shows-v1
{
  "mappings": {
    "properties": {
      "title": {
        "type": "text",
        "fields": {
          "raw": {
            "type": "keyword"
          }
        }
      },
      "city": {
        "type": "keyword"
      },
      "price_cents": {
        "type": "long"
      },
      "starts_at": {
        "type": "date"
      }
    }
  }
}
```

上面的 `title.raw` 是 `title` 的 `keyword` 子字段，写入时无需重复传值。之所以把“搜标题”和“按城市聚合”分成两种底层结构，是因为两者的读取方向刚好相反：

| 字段类型 | 是否分词 | 底层主力结构 | 适用场景 | 常见误区 |
| --- | --- | --- | --- | --- |
| `text` | 是 | 倒排索引（Term -> DocID） | 全文检索、相关性匹配 | 默认禁止直接排序和 `terms` 聚合 |
| `keyword` | 否 | 倒排索引（精确词项）+ `doc_values`（DocID -> 值） | 城市筛选、状态过滤、去重聚合、精确排序 | 无法做部分词匹配（用 `"live"` 查 `"Go Live"` 会落空） |
| `long` / `date` | 否 | BKD Tree 数值索引 + `doc_values` | 价格/时间范围筛选、排序、直方图统计 | 把价格存成字符串会导致 `"100"` 排在 `"20"` 前面 |

价格以最小货币单位（分）存为 `long` 整数，既避免浮点数精度误差，也能保证数值排序和区间过滤正确。

## 实验：用两条文档复核映射

确认上面的 `PUT demo-shows-v1` 已成功执行后，逐段运行下面的写入与查询请求。`refresh=wait_for` 会让写入请求等到新数据刷新为可搜索状态再返回，便于在实验里立即看到结果。

```text Kibana Dev Tools · 写入与检索实验
PUT demo-shows-v1/_doc/1?refresh=wait_for
{
  "title": "Go Live",
  "city": "成都",
  "price_cents": 100,
  "starts_at": "2026-06-01T19:30:00Z"
}

PUT demo-shows-v1/_doc/2?refresh=wait_for
{
  "title": "Live Jazz",
  "city": "上海",
  "price_cents": 20,
  "starts_at": "2026-06-02T20:00:00Z"
}

GET demo-shows-v1/_search
{
  "query": {
    "match": {
      "title": "live"
    }
  },
  "sort": [
    {
      "price_cents": "asc"
    }
  ],
  "aggs": {
    "cities": {
      "terms": {
        "field": "city"
      }
    }
  }
}
```

使用默认 `standard` 分析器时，两条文档的 `title` 都被切分并转小写为 `"live"`，因此都能命中；按 `price_cents` 升序排列时，编号 `2`（20 分）排在编号 `1`（100 分）前面；`cities` 聚合结果中 `"上海"` 与 `"成都"` 各占 1 条。

接着把 `match` 换成对 `title.raw` 的 `term` 精确查询：先查 `"live"`（返回 0 条），再查 `"Go Live"`（命中文档 1）。若对差异仍有疑问，用 `_analyze` 对比 `"title"` 和 `"title.raw"` 的词项输出。

## 独立练习

在测试索引创建时提交示例映射。分别为“标题全文搜索”、“标题完整去重计数”、“城市分布统计”选择对应字段；如果把 `price_cents` 误定义为 `keyword` 字符串，按价格排序会出现什么错误？

## 参考解答

分别使用 `title`、`title.raw`、`city`。如果把价格存成 `keyword` 字符串，排序会按字典序逐字符比较，`"100"` 的首字符 `'1'` 小于 `"20"` 的首字符 `'2'`，导致 100 分排在 20 分前面。上线前务必确定字段语义，已有索引一旦写入数据，修改字段类型通常需要新建索引并重建。

## 验收清单

- [ ] 查询 live 并核对两条命中的价格顺序。 <!-- id:es-mapping-1 -->
- [ ] 比较 title.raw 的精确结果，并核对城市聚合。 <!-- id:es-mapping-2 -->

## 官方参考

- [Elasticsearch · 字段映射（Mapping）](https://www.elastic.co/guide/en/elasticsearch/reference/current/mapping.html)
- [Elasticsearch · text 与 keyword 字段类型](https://www.elastic.co/guide/en/elasticsearch/reference/current/text.html)
