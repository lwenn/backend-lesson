---
id: es-mapping
title: 字段映射与精确筛选
summary: 同一场演出既要按标题搜索，又要按城市统计。
extra: true
---

## 把检索目的写进字段类型

text 分词后匹配，keyword 保留精确值，日期和金额使用能表达范围的类型。一个标题可以同时建分词和原始值子字段。聚合优先使用可按文档读取的 doc values。

假设标题为 Go Live，希望输入 live 能命中，又希望汇总时整个 Go Live 只算一个标题。前一种要对标题做切分、规范化，后一种要保留完整字符串。可以让同一个输入字段产生两个索引表示，避免业务写入时维护两份相同内容。

## 动手验证

```json
{"mappings":{"properties":{"title":{"type":"text","fields":{"raw":{"type":"keyword"}}},"city":{"type":"keyword"},"price_cents":{"type":"long"},"starts_at":{"type":"date"}}}}
```

下面的 title.raw 是 title 的多字段定义，写入文档时只需传入 title。查询词项时检索引由词找到文档，按城市聚合时则要从每条命中文档找到对应城市。doc values 正是为后一个方向准备的列式表示。价格用最小货币单位保存为整数，便于做数值比较。

## 实验：用两条文档复核映射

在本地练习集群的 Kibana Dev Tools 中，先用 PUT demo-shows-v1 和上面的 JSON 建立新索引。随后逐段执行以下请求。refresh=wait_for 使写操作等到文档可检索，便于复现实验。

```text
PUT demo-shows-v1/_doc/1?refresh=wait_for
{"title":"Go Live","city":"成都","price_cents":100}

PUT demo-shows-v1/_doc/2?refresh=wait_for
{"title":"Live Jazz","city":"上海","price_cents":20}

GET demo-shows-v1/_search
{
  "query": {"match": {"title":"live"}},
  "sort": [{"price_cents":"asc"}],
  "aggs": {"cities": {"terms": {"field":"city"}}}
}
```

使用默认分析器时两条标题都能命中，编号 2 排在前面，每个城市各一条。把 match 换成对 title.raw 的 term 查询，先查 live，再查 Go Live。若返回条数不同，使用 _analyze 比较索引词项和完整标题。

## 独立练习

在测试索引创建时提交示例映射。分别为标题全文、标题去重、城市统计选择字段。价格用字符串排序有什么风险？

## 参考解答

分别使用 title、title.raw、city。字符串按字典序可能把 100 排在 20 前面。确定字段语义后再导入数据，字段类型改变通常需要建立新索引并重建。

## 验收清单

- [ ] 查询 live 并核对两条命中的价格顺序。 <!-- id:es-mapping-1 -->
- [ ] 比较 title.raw 的精确结果，并核对城市聚合。 <!-- id:es-mapping-2 -->

## 官方参考

- [www.elastic.co](https://www.elastic.co/guide/en/elasticsearch/reference/current/mapping.html)
