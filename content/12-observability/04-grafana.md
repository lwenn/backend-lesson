---
id: graf
title: Grafana 看板与异常定位
summary: 把一张图变成一次排障的起点。先看订单量和用户影响，再对照下游压力与慢调用。
---

## 接入数据源

将 Prometheus 加为数据源，填写从 Grafana 进程可访问的地址。同机原生进程常用 `http://127.0.0.1:9090`。在 Explore 先验证 up 查询，再从 Dashboard 新建面板，复用上一节的三条表达式。

| 面板 | 展示方式 | 先查什么 |
| --- | --- | --- |
| 请求速率 | Time series，req/s，按 route 分组 | 是整体流量变化还是单一路由？ |
| 5xx 比例 | Stat，百分比 0–1 | 区分无样本、无错误和抓取失败 |
| P99 延迟 | Time series，秒 | 按订单路由筛选，观察尾延迟 |
| 积压或连接池等待 | 时间序列，按实际埋点选单位 | 下游变慢是否发生在接口变慢之前？ |

## 让一张图能按路由筛选

在 Dashboard 的 Variables 新建 Query 变量 route，选择 Prometheus 的 Label values，标签填 route，指标填 http_requests_total。开启多选时用正则匹配，并把时间范围调到实验窗口。

```promql Grafana 面板 · PromQL
sum by (route) (
  rate(http_requests_total{job="goticket-api",route=~"$route"}[$__rate_interval])
)
```

## 把时间线与日志、Trace 对上

给版本发布时刻加注释。在同一时间范围查询错误日志，复制 trace_id 到已接入的 Tempo 或 Jaeger。若使用 Loki，可以为日志字段创建跳转链接。最后导出 Dashboard JSON 放进 Git。

## 容易忽略的细节

- 用一个请求量极低的路由验证空值处理。不要把没有抓到样本显示成 0% 错误。

## 官方参考

- [Grafana · 创建看板](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/create-dashboard/)
- [Grafana · Tempo](https://grafana.com/docs/grafana/latest/datasources/tempo/)
- [Grafana · Docker 部署](https://grafana.com/docs/grafana/latest/setup-grafana/installation/docker/)
