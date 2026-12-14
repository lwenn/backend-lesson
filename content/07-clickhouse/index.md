---
title: ClickHouse 数据分析
summary: 列式存储、MergeTree 与聚合查询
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

把交易数据转成可分析的信号，识别重复投递对销售报表的影响。
