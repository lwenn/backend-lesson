---
id: es-refresh
title: 近实时可见性与索引重建
summary: 新增场次已经写入成功，关键词搜索仍查不到。
extra: true
---

## 写入与可搜索是两个时刻

在 Elasticsearch 中，客户端收到写入成功响应，不代表关键词搜索立刻能查到该文档。索引写入会经历内存缓冲、近实时刷新、事务日志持久化与后台段合并四个阶段：

```text Elasticsearch 近实时写入与段生命周期
                   ┌───────────────────────────────────────────┐
  写请求 ──┬─────► │  In-Memory Buffer (内存索引缓冲区)         │
           │       └───────────────────┬───────────────────────┘
           │                           │ Refresh (默认每 1s 或 buffer 满)
           │                           ▼
           │       ┌───────────────────────────────────────────┐
           │       │  OS Page Cache 里的不可变 Segment (可检索) │ ◄── 搜索可见起点
           │       └─────────┬───────────────────────┬─────────┘
           │                 │ Flush (触发 fsync)     │ 后台 Merge
           ▼                 ▼                       ▼
   Translog (磁盘日志) ──► 落盘 Commit Point     合并为大 Segment
   (防止节点宕机丢数据)    并清空旧 Translog     并物理清除带 .del 标记的旧文档
```

这个链路解释了为什么刚插入一条演出记录后，立即执行 `GET /_doc/<id>` 能拿到文档，但 `_search` 却查不到：

- **Buffer + Translog**：写请求先写进内存缓冲区并追加到磁盘 Translog（开启副本时还需副本确认）即可返回成功；按 ID 获取（Realtime Get）可以直接从尚未刷新的缓冲区/Translog 里读出最新文档。
- **Refresh（默认 1 秒）**：把内存缓冲区生成一个新的不可变 Lucene Segment 写入操作系统的 Page Cache，此时段才对 `_search` 可见——这就是常说的 **NRT（Near Real-Time，近实时）**。如果每次写入都强行 `?refresh=true`，会制造大量零碎小段并拖垮合并性能；测试或需要立即反馈的场景可谨慎使用 `?refresh=wait_for`，让请求等到下一个周期刷新后再返回。
- **Flush 与 Merge**：定期触发 Flush 把内存中的段 `fsync` 落盘并清空已持久化部分的 Translog；后台 Merge 线程再持续把许多小段合并为少数大段，并真正剔除被标记删除（`.del`）或已更新的旧版本文档。

## 案例推演：用 _reindex 与别名零停机重建索引

随着业务演进，若需要把 `title` 从默认分词器更换为 `analysis-ik`，Elasticsearch 不允许直接修改已有字段的类型或分词器。正确的零停机方案是：**读请求走别名（Alias）** -> **新建 `v2` 索引** -> **`_reindex` 搬迁存量并追平增量** -> **原子切换别名**。

```text Kibana Dev Tools · 零停机重建与别名切换
# 1. 先让业务读入口统一指向别名 demo-shows-read（初始绑定 v1）
POST _aliases
{
  "actions": [
    { "add": { "index": "demo-shows-v1", "alias": "demo-shows-read" } }
  ]
}

# 2. 创建带新映射的 v2 索引（这里示例为 city 增加 raw 或更换分析器）
PUT demo-shows-v2
{
  "mappings": {
    "properties": {
      "title": { "type": "text", "fields": { "raw": { "type": "keyword" } } },
      "city": { "type": "keyword" },
      "price_cents": { "type": "long" },
      "starts_at": { "type": "date" }
    }
  }
}

# 3. 搬迁历史数据（数据量大时建议加 wait_for_completion=false 异步任务执行）
POST _reindex
{
  "source": { "index": "demo-shows-v1" },
  "dest": { "index": "demo-shows-v2" }
}

# 4. 核对文档数与抽样查询无误后，原子切换读别名
POST _aliases
{
  "actions": [
    { "remove": { "index": "demo-shows-v1", "alias": "demo-shows-read" } },
    { "add": { "index": "demo-shows-v2", "alias": "demo-shows-read" } }
  ]
}
```

如果搬迁期间线上仍在产生新订单或新场次，单靠 `_reindex` 一次快照会漏掉切换窗口期的新写入。因此业务方通常还要配合消息队列或基于时间戳/版本号的增量同步任务：在启动 `_reindex` 前记录一个安全水位，搬迁完成后从该水位开始把期间的新增、更新与删除重放进 `v2`，甚至在回退观察窗口内把新写入双写到 `v1` 和 `v2`，确认稳定后再下线 `v1`。

## 独立练习

如果因为交易提交后搜索列表还没刷新，就向用户提示“下单未生成”，这种设计错在哪里？大规模更换分析器时，只做一次 `_reindex` 全量复制为什么不够？

## 参考解答

交易提交成功应直接以主库返回的新订单号为准，不能依赖近实时搜索引擎的延迟列表来反推事务状态。大规模重建索引时，`_reindex` 只读取触发时刻的快照（或消耗数小时才能完成），期间产生的新增、修改和删除事件都会缺失；因此必须记录快照水位，追平期间变更事件并核对文档数与关键查询结果后，再通过 `_aliases` 原子切流，并在回退窗口内保留旧索引及同步链路。

## 官方参考

- [Elasticsearch · 近实时刷新（Refresh）](https://www.elastic.co/guide/en/elasticsearch/reference/current/indices-refresh.html)
- [Elasticsearch · _reindex 重建索引](https://www.elastic.co/guide/en/elasticsearch/reference/current/docs-reindex.html)
- [Elasticsearch · 索引别名（Aliases）](https://www.elastic.co/guide/en/elasticsearch/reference/current/aliases.html)
