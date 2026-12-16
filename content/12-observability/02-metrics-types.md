---
id: metrics-types
title: Counter、Gauge 与直方图
summary: 服务重启后累计订单数下降，图表为什么出现负增长？
---

## 按测量语义选类型

累计计数器可以重置，先按实例求 rate 再相加。队列深度可增可减，应当作为 Gauge。延迟直方图按桶累计，边界应靠近实际服务目标。

累计计数器从启动以来不断增长，两个实例分别重启时基数会回到零。先在每个实例上计算速率，工具才有机会识别各自的重置。队列长度允许下降，计算下降量时不能把它当作计数器重启。延迟则要知道有多少次观测低于不同阈值，才能计算达标比例。

## 动手验证

```promql
sum by (route) (rate(http_requests_total[5m]))
# 经典直方图中 300ms 以内的比例
sum(rate(http_request_duration_seconds_bucket{le="0.3"}[5m]))
 / sum(rate(http_request_duration_seconds_count[5m]))
```

经典直方图的桶是累积的。耗时 80ms 的请求会同时计入小于等于 100ms、300ms 和更大的桶。若 300ms 桶每秒增长 95，而总样本每秒增长 100，达标比例为 95%。不能把不同桶的计数相加当作总请求数。先确认所有实例都配置了 0.3 秒边界。

## 独立练习

如果没有 0.3 这个桶，查询能得到正确比例吗？为什么不能用用户 ID 标记每条序列？

## 参考解答

精确阈值需要对应桶，缺失会得到空结果。增加标签会按组合扩张序列数量。用路由模板和状态分类聚合，把单次请求标识保存在日志或样本关联信息中。

## 官方参考

- [prometheus.io](https://prometheus.io/docs/concepts/metric_types/)
