---
name: Loki
category: 测试与可观测性
level: 进阶
summary: 按标签索引日志流，在查询时解析内容。
repo: https://github.com/grafana/loki
docs: https://grafana.com/docs/loki/latest/
related:
- logs-query
- logging
---

## 在 GoTicket 中的职责

按官方本地安装配置 Loki 和采集器，接收 ticket-api 的结构化日志。用 service、环境等有限集合做标签，订单号保留在 JSON 体内以控制流数量。

## 最小实验

```logql
{service="ticket-api"} |= "issued" | json | order_id="42"
```

查询先按 service 标签选择日志流，再保留含 issued 的整行日志，最后解析 JSON 并比较订单号。试着先去掉最后两步，逐步恢复，找到结果从有到无的位置。若日志写成嵌套对象，解析后的字段名可能改变。把订单号留在正文中，可以避免为每笔订单创建新的日志流。

## 选型与排错

空结果需检查采集标签、时间范围和 JSON 解析错误。Loki 适合从指标跳转排错，不应替代强一致的财务审计账本。
