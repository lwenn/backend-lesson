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

演出搜索关心哪些文档命中，销售统计关心哪些交易可以计入金额。先检查分词、字段映射与筛选，再将出票事件写进 ClickHouse。用重复记录和跨日到达的样本，核对查询结果与交易事实是否一致。
