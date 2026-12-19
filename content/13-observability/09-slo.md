---
id: '9.2'
title: SLI、SLO 与告警规则
summary: 从四个黄金指标选择 SLI，定义服务目标，用 PromQL 和 Alertmanager 配置能指导排障的告警。
---

## 区分 SLI、SLO、SLA 与四个黄金指标

先分清三个容易混淆的可靠性概念，再决定把哪一类目标放进告警系统：

| 概念 | 含义 | GoTicket 实践示例 | 达不到时的动作 |
| --- | --- | --- | --- |
| **SLI（服务等级指标）** | 衡量服务好坏的**定量观测比例** | 有效下单中 500ms 内成功受理且非 5xx 的比例 | 仅是客观测量读数，持续采集 |
| **SLO（服务等级目标）** | 团队内部承诺在某周期内 **SLI 应达到的阈值** | 30 天内 ≥ `99.9%`（对应 `0.1%` 错误预算） | **触发告警、冻结高风险发布**，优先修稳定性 |
| **SLA（服务等级协议）** | 对外签署的**商业合同与违约条款**（通常比 SLO 更宽松） | 月度可用性低于 `99.5%` 时退还部分费用 | 触发商业赔付或法务违约流程 |

选择 SLI 时可参考 Google SRE 总结的**四个黄金指标（Four Golden Signals）**：
1. **延迟（Latency）**：重点看 P95/P99，平均值会掩盖长尾卡顿；区分成功请求与失败请求的延迟。
2. **流量（Traffic）**：QPS/TPS 的突增或异常跌零。
3. **错误率（Errors）**：HTTP 5xx 比例与核心业务失败率（把“库存售罄返回 409”与“系统依赖故障”严格分开）。
4. **饱和度（Saturation）**：CPU 节流、内存、数据库连接池使用率与队列积压深度。

## PromQL 告警规则与最低流量保护

好的告警必须满足**可行动（Actionable）**——半夜叫醒工程师的告警必须是真正影响大量用户的故障。在编写 5xx 错误比例告警时，**务必加上最低流量保护**（例如总请求速率 `> 1` req/s）：否则凌晨两点只有 1 个测试请求偶然超时返回 500，错误率瞬间算出 `100%` 就会触发误报。

```yaml prometheus/alerts.yaml
groups:
  - name: goticket-api-alerts
    rules:
      # P0 告警：流量大于 1 req/s 时，5xx 错误率持续 2 分钟超过 1%
      - alert: HighHTTP5xxErrorRate
        expr: |
          (
            sum(rate(http_requests_total{job="goticket-api",status=~"5.."}[5m]))
            / (sum(rate(http_requests_total{job="goticket-api"}[5m])) > 1)
          ) > 0.01
        for: 2m
        labels:
          severity: critical
        annotations:
          summary: "goticket-api 5xx 错误率异常 (> 1%)"
          description: "当前 5xx 错误率 {{ $value | humanizePercentage }}，请立即检查日志与下游依赖。"

      # P1 告警：接口 P99 延迟持续 5 分钟超过 500ms
      - alert: HighP99Latency
        expr: |
          histogram_quantile(
            0.99,
            sum by (le) (rate(http_request_duration_seconds_bucket{job="goticket-api"}[5m]))
          ) > 0.5
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "goticket-api P99 延迟超过 500ms"
          description: "当前整体 P99 延迟为 {{ $value | humanizeDuration }}，请按 route 分组排查慢调用。"
```

第一条规则先用 `rate(...[5m])` 计算过去 5 分钟速率，再要求持续满足 `for: 2m` 过滤短暂抖动；第二条对全路由汇总时，低流量核心交易路由变慢容易被高频 `/healthz` 掩盖，生产环境应进一步拆分关键路由（如 `route="/api/orders"`）单独设告警。

## Alertmanager 分组、路由与抑制防风暴

光有 Prometheus 规则还不够，**Alertmanager** 负责把同一故障收敛为一条有效通知，防止告警风暴：
- **分组（Group）**：同一集群 50 个实例同时报超时，按 `alertname` 与 `service` 合并为 1 条通知。
- **分级路由（Route）**：`severity=critical` 走电话/短信值班通道，`warning` 发飞书/钉钉群。
- **抑制（Inhibit）**：当数据库实例彻底宕机（`PostgresDown`）时，自动抑制所有下游接口的 `HighHTTP5xxErrorRate`，只留根因告警。
- **静默（Silence）**：计划内数据库升级维护窗口期在 UI 临时静默指定标签告警。

```yaml alertmanager.yml
global:
  resolve_timeout: 5m

route:
  group_by: ["alertname", "service"]
  group_wait: 30s       # 同组首个告警到达后等待 30s，收集同批告警一起发出
  group_interval: 5m
  repeat_interval: 4h
  receiver: "team-im"
  routes:
    - matchers:
        - severity="critical"
      receiver: "oncall-pager"

inhibit_rules:
  - source_matchers:
      - alertname="PostgresDown"
    target_matchers:
      - alertname="HighHTTP5xxErrorRate"
    equal: ["env"]

receivers:
  - name: "team-im"
    webhook_configs:
      - url: "http://127.0.0.1:9099/webhook/im"
  - name: "oncall-pager"
    webhook_configs:
      - url: "http://127.0.0.1:9099/webhook/pager"
```

## 容易忽略的细节

- 记得在 `prometheus.yml` 中配置 `rule_files: ["alerts.yaml"]` 与 `alerting.alertmanagers`，并执行 `promtool check rules alerts.yaml` 校验表达式语法。
- `for: 2m` 指的是表达式连续评估为真的持续时间；实际收到通知的延迟 = 抓取间隔 + 规则评估间隔 + `for` 时长 + Alertmanager `group_wait`。期间只要有一次评估恢复正常，`for` 计时器就会清零重算。

## 官方参考

- [Prometheus · 告警规则配置](https://prometheus.io/docs/prometheus/latest/configuration/alerting_rules/)
- [Prometheus · Alertmanager 路由与抑制配置](https://prometheus.io/docs/alerting/latest/configuration/)
