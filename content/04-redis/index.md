---
title: Redis 缓存与限流
summary: 缓存策略、热点治理与幂等设计
icon: layers
tone: coral
quiz:
  question: 每次查询的无效 ID 都不同，为什么空值缓存效果很差？
  answers:
    - 同一键没有第二次访问
    - 缓存永远不能保存空结果
    - Redis 只允许读取热点键
  correct: A
  explanation: 负缓存靠重复访问命中。对大量不同的无效 ID，先考虑参数校验、速率限制和存在性过滤。
---

控制高峰期数据库压力，在缓存故障时保留关键业务约束。
