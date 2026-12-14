---
id: obs-lab
title: 定位一次出票延迟
summary: 用一次可控的本地慢调用演练，从看板定位到函数，并核对恢复效果。
isMilestone: true
---

## 构造一个可复现的变化

本地连续发请求，记录至少一个完整查询窗口的基线。只在测试分支给一个有独立 Span 的仓库方法增加 200ms 延迟。保持相同请求构成与并发，记录改动时刻。

## 整理证据

选一条慢 Trace 和正常 Trace，按相同路由对比。若 API 只做异步受理，记得同时量受理至出票的端到端耗时，Worker 变慢可能只改变积压。

| 证据 | 记录什么 |
| --- | --- |
| 看板 | 查询时间范围、请求量、5xx、P99 和单位 |
| 调用链 | trace_id、入口与子 Span 的时间关系 |
| 修复 | 去掉延迟后再测，排除滑动窗口残留 |

## 容易忽略的细节

- 睡眠主要消耗等待时间，CPU Profile 可能看不到明显热点。结合 Trace 和 goroutine 状态解释差异。

## 实验：让告警触发并恢复

1. 使用本地测试路由制造一小段 5xx，持续到满足规则窗口。
2. 观察规则状态从 pending 到 firing，在测试接收端确认通知。
3. 恢复服务，等窗口内错误比例回落，记录解除时间。

## 验收清单

- [ ] 三项 Grafana 面板都能随流量变化，单位正确。 <!-- id:cobs-lab_1 -->
- [ ] 从一条日志找到对应 Trace，指出增加约 200ms 的子调用。 <!-- id:cobs-lab_2 -->
- [ ] 保留告警触发及恢复时间，能解释与 for 参数的差异。 <!-- id:cobs-lab_3 -->

## 官方参考

- [Grafana · 创建看板](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/create-dashboard/)
- [Grafana · Tempo](https://grafana.com/docs/grafana/latest/datasources/tempo/)
