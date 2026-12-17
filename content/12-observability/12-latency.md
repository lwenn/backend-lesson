---
id: obs-lab
title: 定位一次出票延迟
summary: 用一次可控的本地慢调用演练，从看板定位到函数，并核对恢复效果。
isMilestone: true
milestoneBadge: 实战
---

## 构造一个可复现的变化

启动本地 Prometheus、Grafana、OTel Collector 与 Jaeger 后，先以正常版本连续发压至少一个完整查询窗口（如 2 分钟）作为基线，保存正常订单的 Grafana 截图与 Trace 样本。

为了安全且可逆地制造一次慢调用，**不要直接把延迟硬编码进正常代码**，而是在仅限本地演练的 Repository 方法（如 `Reserve`）中通过受控环境变量注入（例如读取 `INJECT_RESERVE_DELAY`）：

```go internal/repo/order_delay_demo.go
// 仅用于本地可观测性演练：启动时设置 INJECT_RESERVE_DELAY=200ms 复现慢调用，演练后 unset 即可恢复
if raw := os.Getenv("INJECT_RESERVE_DELAY"); raw != "" {
	if d, err := time.ParseDuration(raw); err == nil && d > 0 {
		time.Sleep(d)
	}
}
```

重新启动服务并开启 `INJECT_RESERVE_DELAY=200ms`，保持完全相同的并发请求构成和速率（每轮使用不同的幂等键或场次测试数据，防止请求直接命中幂等缓存而绕过 `Reserve` 方法），继续发压观察看板曲线与追踪瀑布图。

## 整理排障证据

选一条注入后的慢 Trace 与一条基线 Trace，按相同 `route` 对比。若 API 采用异步出票，还要同时记录从下单受理、Outbox 发布、开始消费到出票成功的端到端耗时，防止 Worker 变慢只表现在队列积压上而漏过问题。

演练过程中建议直接按以下模板留存排障证据（写入你的实验笔记）：

| 证据维度 | 基线状态（未注入延迟） | 故障状态（`INJECT_RESERVE_DELAY=200ms`） | 恢复后状态（移除环境变量并重启） |
| --- | --- | --- | --- |
| **Grafana 看板** | QPS / 5xx 比例 / P99（注明时间窗与单位 `s`） | P99 抬升幅度、曲线拐点时刻 | 滑动窗口清空后 P99 回落时刻 |
| **日志与 Trace** | 正常订单 `trace_id` 及各 Span 耗时 | 慢请求 `trace_id`、耗时增加 ~200ms 的具体子 Span 名称 | 恢复后抽样 `trace_id` 确认子 Span 耗时回落 |
| **CPU vs 等待** | CPU Profile 热点占比 | `order.reserve` 总耗时增加 200ms 但 CPU 耗时几乎不变 | 积压队列清空时间点 |
| **告警状态机** | `Inactive` | `pending` 时刻 → `firing` 时刻 → 收到通知时刻 | 停止注入后规则解除 (`resolved`) 时刻与 `for` 差值 |

## 容易忽略的细节

- `time.Sleep(200ms)` 主要消耗的是**等待时间（Goroutine 休眠）**，几乎不占用 CPU。因此此时去抓 CPU Profile 火焰图不会看到明显热点；必须结合 Trace 瀑布图与 Goroutine 栈把“CPU 密集计算慢”和“I/O 或等待慢”区分开。
- 撤掉延迟注入后，Grafana 上的 `rate(...[5m])` 与 P99 不会瞬间跌回基线，而是随着 5 分钟滑动窗口内旧慢样本逐步滑出才慢慢回落，记录时要注意“代码修复生效时刻”和“看板曲线完全恢复时刻”的差值。

## 实验：让告警触发并恢复

1. 使用本地测试路由制造一小段 HTTP 5xx（并保证总流量满足上一节配置的最低流量保护），持续时间略长于告警规则的 `for` 时长。
2. 在 Prometheus Alerts 页面观察规则状态从 `pending` 变为 `firing`，并在 Alertmanager 测试接收端确认收到分组通知。
3. 恢复测试路由返回 200，等滑动窗口内旧 5xx 比例回落到阈值以下，记录告警解除时间。

将规则**首次越线（进入 `pending`）**、**正式触发（进入 `firing`）**、**接收端收到通知**、**规则恢复解除**四个时间点分别记录在证据表中。若服务已恢复却迟迟未解除告警，核对查询窗口 `[5m]` 内是否仍有旧错误样本残留。

## 验收清单

- [ ] 三项 Grafana 面板都能随流量变化，单位正确。 <!-- id:cobs-lab_1 -->
- [ ] 从一条日志找到对应 Trace，指出增加约 200ms 的子调用。 <!-- id:cobs-lab_2 -->
- [ ] 保留告警触发及恢复时间，能解释与 for 参数的差异。 <!-- id:cobs-lab_3 -->

## 官方参考

- [Grafana · 创建看板与面板配置](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/create-dashboard/)
- [Grafana · Tempo 链路追踪数据源](https://grafana.com/docs/grafana/latest/datasources/tempo/)
