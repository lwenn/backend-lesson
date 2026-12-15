---
id: es-refresh
title: 近实时可见性与索引重建
summary: 新增场次已经写入成功，关键词搜索仍查不到。
extra: true
---

## 写入与可搜索是两个时刻

搜索引擎通过 refresh 打开新段。即使写入已确认，搜索也可能暂时读到上一个视图。每次写都强制刷新会产生大量小段和合并压力。

## 案例推演

在测试索引写入一个新 ID，立刻分别执行按 ID 获取与按关键词查询。再用 refresh=wait_for 写另一条记录，比较响应耗时和可见性。

## 独立练习

大规模更换分析器时，如何让读请求不中断？只做一次全量复制够吗？

## 参考解答

建立新版本索引，记录全量快照水位，追平其后的新增、更新和删除事件，核对结果后切换读别名。保留旧索引及同步路径直到回退窗口结束。

## 官方参考

- [www.elastic.co](https://www.elastic.co/guide/en/elasticsearch/reference/current/indices-refresh.html)
