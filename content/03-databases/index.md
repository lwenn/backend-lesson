---
title: 关系型数据库
summary: PostgreSQL、MySQL 与事务锁
icon: database
tone: orange
quiz:
  question: 库存初始值为 1。两个事务都读到了 1，哪种做法能约束最终结果？
  answers:
    - 提高连接池上限
    - 用普通 SELECT 再读一次
    - 同一事务内做条件扣减，影响 1 行才创建订单
  correct: C
  explanation: 写入时同时检查余量。后到的事务可能等待、影响 0 行或遇到序列化冲突，不能据第一次读取结果直接创建订单。
---

用执行计划解释查询，用两个会话复现锁等待，用对账 SQL 检查超卖。
