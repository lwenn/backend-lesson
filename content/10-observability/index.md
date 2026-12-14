---
title: 可观测性
summary: Prometheus、Grafana 与 OTel
icon: activity
tone: coral
quiz:
  question: Grafana 中要显示整个服务的 P99，如何组合多个实例的经典直方图？
  answers:
    - 保留 le，聚合各桶速率后计算分位数
    - 把各实例 P99 直接求平均
    - 把每笔订单 ID 加到指标标签中
  correct: A
  explanation: 先对每条时间序列使用 rate，再按桶上界聚合。分位数不能直接做算术平均。
---

从看板发现异常，借日志与 Trace 定位慢请求，最后用告警验证恢复。
