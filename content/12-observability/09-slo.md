---
id: '9.2'
title: SLI、SLO 与告警规则
summary: 从四个黄金指标选择 SLI，定义服务目标，用 PromQL 和 Alertmanager 配置能指导排障的告警。
---

## 监控什么？四个黄金指标（Four Golden Signals）

先把业务承诺写成可以测量的比例。SLI 是观测得到的指标，例如合格订单中 30 秒内出票的比例。SLO 规定目标和周期，例如 30 天内至少 99.9%。如果只把已经出票的订单放进分母，最严重的永久积压反而不会出现在指标里。

Google SRE 总结的四大核心监控维度：**1. 延迟（Latency）**（重点看 P95/P99，平均值会掩盖长尾卡顿）；**2. 流量（Traffic）**（QPS/TPS 突增或骤降）；**3. 错误率（Errors）**（5xx 比例、业务失败率）；**4. 饱和度（Saturation）**（CPU、内存、数据库连接池使用率、磁盘剩余空间）。

## PromQL 告警规则与防告警风暴设计

好的告警必须满足“可行动（Actionable）”——半夜叫醒工程师的告警必须是真正影响用户的故障。在 **Alertmanager** 中必须配置：**分级**（P0 电话/短信、P1 钉钉/飞书、P2 邮件）、**分组（Group）**（同一集群 50 个 Pod 报错合并为 1 条告警）、**抑制（Inhibit）**（当整个机房/数据库宕机时，自动抑制所有下游接口超时告警）、**静默（Silence）**（计划维护窗口期屏蔽告警）。

```yaml prometheus/alerts.yaml
groups:
  - name: goticket-api-alerts
    rules:
      # P0 告警：5xx 错误率持续 2 分钟超过 1%
      - alert: HighHTTP5xxErrorRate
        expr: |
          sum(rate(http_requests_total{job="goticket-api",status=~"5.."}[5m]))
          / sum(rate(http_requests_total{job="goticket-api"}[5m])) > 0.01
        for: 2m
        labels:
          severity: critical
        annotations:
          summary: "goticket-api 5xx 错误率异常 (> 1%)"
          description: "当前错误率 {{ $value | humanizePercentage }}，请立即排查日志与下游依赖。"

      # P1 告警：接口 P99 延迟持续 5 分钟超过 500ms
      - alert: HighP99Latency
        expr: histogram_quantile(0.99, sum(rate(http_request_duration_seconds_bucket{job="goticket-api"}[5m])) by (le)) > 0.5
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "goticket-api P99 延迟超过 500ms"
```

第一条规则每次评估都使用最近五分钟的速率，for 又要求条件连续成立两分钟。前者决定用哪些样本计算，后者过滤短暂越线。第二条按全部路由汇总，低流量的关键接口变慢时可能被其他接口掩盖，需要单独为交易路由观察分位数。

## 把目标写成可测的 SLO

例如把一周内有效下单请求中没有出现 5xx 的比例作为 SLI，目标为 99.9%。在 100 万次符合口径的请求中，错误预算为 1,000 次。单独监控超时、错误拒绝和最终出票失败，防止只看 HTTP 受理成功。

明确哪些失败来自系统，哪些是符合承诺的业务拒绝。库存确实售罄而返回的 409 可以是正常结果，依赖中断却误报售罄则应当作失败。将判定条件对应到具体业务错误码，才有办法重算历史窗口。

## 容易忽略的细节

- 把规则文件加入 prometheus.yml 的 rule_files，再配置 alerting.alertmanagers。for 是表达式持续满足的时间，实际收到通知还要考虑抓取、规则评估和通知分组。低流量时为比例告警增加请求量条件。
- 假设每 30 秒算一次规则，第一次在 10:00:30 观察到越线，for 设置为两分钟。持续满足时最早在 10:02:30 进入 firing。期间若有一次评估恢复正常，下一次越线需要重新计时。

## 官方参考

- [Prometheus · 告警规则](https://prometheus.io/docs/prometheus/latest/configuration/alerting_rules/)
