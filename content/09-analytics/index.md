---
title: 搜索与数据分析
summary: 全文检索、倒排索引与 ClickHouse
icon: chart
tone: orange
quiz:
  question: 明细表有 4 行，3 个不同事件，为什么不能直接 SUM 金额？
  answers:
  - 重复事件会重复贡献金额
  - 列数据库不支持求和
  - 排序键会自动拒绝重复行
  correct: A
  explanation: MergeTree 的排序键不施加唯一约束。确定事件唯一性和版本后，再按业务口径聚合。
---

本模块为**选修进阶模块**，涵盖 Elasticsearch 全文检索与 ClickHouse 数据分析两条工程主线。演出搜索关心哪些文档命中与相关性排序，销售统计关心哪些交易可以计入金额。先检查分词、字段映射与近实时刷新，再将出票事件写进 ClickHouse，通过稀疏索引、去重基数、物化视图与迟到样本，核对查询结果与交易事实是否一致。
