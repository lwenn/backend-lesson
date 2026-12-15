---
id: logs-query
title: 从告警定位到一笔订单
summary: 错误率上升时，怎样从百万条日志里找出异常订单而不制造海量索引？
---

## 先限定日志流

Loki 用低基数标签选择流，再解析内容中的请求号、错误码与订单号。把每个 ID 变成标签会导致流碎片化。保留事件时间、采集时间和部署版本便于对齐。

## 动手验证

```text
{service="ticket-api",env="staging"} | json | code="DB_TIMEOUT"
{service="ticket-worker",env="staging"} | json | order_id="42"
```

## 独立练习

第一条查到超时，但第二条显示随后出票成功，能否对订单执行补发？还应查询哪种证据？

## 参考解答

先核实交易库状态、幂等键和消费者去重表。日志可能重复、缺失或乱序，不能作为唯一写入依据。按订单号关联业务、按请求号区分尝试、按版本对照发布时间。

## 官方参考

- [grafana.com](https://grafana.com/docs/loki/latest/query/)
