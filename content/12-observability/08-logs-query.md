---
id: logs-query
title: 从告警定位到一笔订单
summary: 错误率上升时，怎样从百万条日志里找出异常订单而不制造海量索引？
---

## 理解 Loki 标签模型与高基数陷阱

与 Elasticsearch 对整条 JSON 正文做全文倒排索引不同，**Grafana Loki 只为少数低基数“流标签（Stream Labels）”建索引**，日志正文则在压缩分块（Chunk）中顺序存放、查询时再按需解压过滤。

- **适合做标签（Labels）的字段**：取值集合有限且稳定的部署维度，例如 `service="goticket-api"`、`env="staging"`。
- **严禁做标签的字段**：`order_id`、`user_id`、`request_id`、`trace_id`。如果把百万级高基数 `order_id` 设为标签，Loki 会为每一笔订单创建一条独立的日志流与索引条目，引发严重的**流碎片化（Stream Fragmentation）**，耗尽索引内存并拖慢查询。

正确做法是**先用低基数标签缩小日志流与时间范围，再用管道解析器 `| json` 过滤正文里的业务字段**。

## 动手验证：LogQL 跨服务关联排查

使用统一的服务名 `goticket-api` 与 `goticket-worker`，按告警发生的时间窗逐条执行以下 LogQL 查询：

```logql LogQL · 先按流筛选，再解析 JSON 业务字段
# 1. 在 API 日志流中检索发生数据库超时的记录，提取 order_id / trace_id
{service="goticket-api",env="staging"} | json | code="DB_TIMEOUT"

# 2. 拿着上一步查到的 order_id，去 Worker 日志流核对后续异步出票结果
{service="goticket-worker",env="staging"} | json | order_id="42"

# 3. 也可以跨服务用同一个 trace_id 串出 API 与 Worker 的完整日志时间线
{env="staging",service=~"goticket-.*"} | json | trace_id="4bf92f3577b34da6a3ce929d0e0e4736"
```

第一条帮你定位哪笔订单在接口层遭遇了超时；拿到 `order_id` 或 `trace_id` 后，第二、三条可以核对任务是否通过事务发件箱被 Worker 接手并最终出票。注意查询字段名称必须与 Go `slog` 实际输出的 JSON 键名完全一致；如果 API 在生成订单号前就已经超时，应改按 `request_id` 查询或核对请求入参日志。

## 独立练习

如果第一条查到 API 返回超时，第二条却显示 `goticket-worker` 随后成功出了票，运维或客服能否直接对这笔订单执行人工补发？还应当核查哪种权威证据？

## 参考解答

不能直接补发。必须先核实**主交易数据库的订单最终状态、幂等键记录以及 Worker 消费去重表**。日志系统在极端高负载下可能出现重复采集、乱序或丢失，只能作为排障线索，不能代替数据库事务状态作为资金或票务补偿的唯一依据。

## 官方参考

- [Grafana Loki · LogQL 日志查询语法](https://grafana.com/docs/loki/latest/query/)
- [Grafana Loki · 标签设计与高基数避坑](https://grafana.com/docs/loki/latest/get-started/labels/)
