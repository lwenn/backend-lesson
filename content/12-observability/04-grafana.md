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

建议让第一排面板同时显示合格请求量、错误率和延迟。只看错误数很容易误判。例如错误数从 10 增至 20，但请求量从 1000 增至 1 万，比例其实从 1% 降至 0.2%。先对齐时间范围和过滤条件，再判断异常是否影响了更多用户。

## 让一张图能按路由筛选

在 Dashboard 的 Variables 新建 Query 变量 route，选择 Prometheus 的 Label values，标签填 route，指标填 http_requests_total。开启多选时用正则匹配，并把时间范围调到实验窗口。

```promql Grafana 面板 · PromQL
sum by (route) (
  rate(http_requests_total{job="goticket-api",route=~"$route"}[$__rate_interval])
)
```

先只选一条路由，确认面板数值与 Prometheus 查询页相同。再开启多选并核对变量展开后的正则。若合并不同路由，需要对分子和分母分别求和，不能把请求量相差很大的两条路由的错误率直接平均。

## 把时间线与日志、Trace 对上

给版本发布时刻加注释。在同一时间范围查询错误日志，复制 trace_id 到已接入的 Tempo 或 Jaeger。若使用 Loki，可以为日志字段创建跳转链接。最后导出 Dashboard JSON 放进 Git。

把图表聚焦到第一个异常点前后几分钟。确认发布时间、队列深度和连接等待变化的先后顺序。若发布前延迟已开始上升，不能仅凭两者接近就把发布认作原因。保留正常样本和异常样本作对照。

## 容易忽略的细节

- 用一个请求量极低的路由验证空值处理。不要把没有抓到样本显示成 0% 错误。
- 先让一个接口连续返回成功，再停止请求，但保持服务可抓取。前一段的分母大于零，错误比例为零。等请求全部滑出窗口，分母变成零，比例就失去了定义。再对照 up 区分无访问与采集中断。

## 官方参考

- [Grafana · 创建看板](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/create-dashboard/)
- [Grafana · Tempo](https://grafana.com/docs/grafana/latest/datasources/tempo/)
- [Grafana · Docker 部署](https://grafana.com/docs/grafana/latest/setup-grafana/installation/docker/)
