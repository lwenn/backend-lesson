---
id: metrics-types
title: Counter、Gauge 与直方图
summary: 服务重启后累计订单数下降，图表为什么出现负增长？
---

## 按测量语义选类型

累计计数器可以重置，先按实例求 rate 再相加。队列深度可增可减，应当作为 Gauge。延迟直方图按桶累计，边界应靠近实际服务目标。

## 动手验证

```promql
sum by (route) (rate(http_requests_total[5m]))
# 经典直方图中 300ms 以内的比例
sum(rate(http_request_duration_seconds_bucket{le="0.3"}[5m]))
 / sum(rate(http_request_duration_seconds_count[5m]))
```

## 独立练习

如果没有 0.3 这个桶，查询能得到正确比例吗？为什么不能用用户 ID 标记每条序列？

## 参考解答

精确阈值需要对应桶，缺失会得到空结果。增加标签会按组合扩张序列数量。用路由模板和状态分类聚合，把单次请求标识保存在日志或样本关联信息中。

## 官方参考

- [prometheus.io](https://prometheus.io/docs/concepts/metric_types/)
