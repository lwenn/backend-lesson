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

为演出标题和城市筛选设计搜索索引，再用 ClickHouse 汇总销售额，验证重复投递和迟到数据对报表的影响。
