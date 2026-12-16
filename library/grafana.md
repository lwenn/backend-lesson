---
name: Grafana
category: 测试与可观测性
level: 必修
summary: 把请求、资源与队列指标放到同一时间轴。
repo: https://github.com/grafana/grafana
docs: https://grafana.com/docs/grafana/latest/
related:
- graf
- burn-rate
---

## 在 GoTicket 中的职责

安装并启动本地 Grafana，添加 Prometheus 数据源，用 Explore 先验证查询。每个面板明确单位、聚合维度与时间窗口，把发布时刻记录为注释。

## 最小实验

```promql
sum by (route) (rate(http_requests_total{status=~"5.."}[5m]))
/ sum by (route) (rate(http_requests_total[5m]))
```

假设同一路由过去五分钟平均每秒处理 200 次请求，其中 4 次返回 5xx，结果就是 0.02。面板选择按 0 到 1 的值显示百分比，读数为 2%。若某个路由从未产生 5xx 序列，分子可能缺失。遇到空图，先分别执行上下两行的查询，确认标签和采集数据是否齐全。

## 选型与排错

用 up 检查抓取是否中断，再核对数据源的时间范围和面板变换。没有采集到请求和请求全部成功需要分开显示。
