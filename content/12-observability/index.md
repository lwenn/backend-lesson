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

用户报告出票慢时，先判断影响范围，再把一条请求的日志、处理跨度和消息等待时间对齐。用本地可控的延迟验证自己的判断，并记录故障出现、告警触发、修复和恢复之间的时间差。
