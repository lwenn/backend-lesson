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

## 选型与排错

将比值显示为 0 到 1 的百分比单位。无错误序列时分子可能为空，不能把采集断链当成零错误。先查 up、标签名和数据源时间范围，再检查面板变换。
