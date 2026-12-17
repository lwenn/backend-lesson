---
id: prom
title: Prometheus 埋点与 PromQL
summary: 给 Gin 接口记录请求次数和耗时分布，再从原始时间序列算出吞吐、错误率和 P99。
---

## 定义可聚合的指标

用 Counter 记录累计请求，Histogram 按累积桶统计耗时。在 `Attach` 中要注意两件事：第一，**把 `/metrics` 路由注册在 `r.Use(...)` 监控中间件之前**，避免 Prometheus 每 15 秒一次的抓取流量把 `/metrics` 本身计入业务吞吐和耗时；第二，标签只使用有限基数的 `method`、`route` 与 `status` 模板，**并在单元测试中改用独立的 `prometheus.NewRegistry()`**，防止多次初始化对全局默认注册表重复注册触发 panic。

```go internal/metrics/http.go
package metrics

import (
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

func Attach(r *gin.Engine, reg prometheus.Registerer, gatherer prometheus.Gatherer) {
	req := prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "http_requests_total",
		Help: "Completed API requests",
	}, []string{"method", "route", "status"})

	dur := prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "http_request_duration_seconds",
		Help:    "Request duration in seconds",
		Buckets: []float64{.01, .025, .05, .1, .2, .3, .5, 1, 2, 5},
	}, []string{"method", "route"})

	reg.MustRegister(req, dur)

	// 先暴露 /metrics，再挂业务监控中间件，避免抓取端点污染业务请求指标
	r.GET("/metrics", gin.WrapH(promhttp.HandlerFor(gatherer, promhttp.HandlerOpts{})))

	r.Use(func(c *gin.Context) {
		start := time.Now()
		c.Next()
		route := c.FullPath()
		if route == "" {
			route = "unmatched"
		}
		status := strconv.Itoa(c.Writer.Status())
		req.WithLabelValues(c.Request.Method, route, status).Inc()
		dur.WithLabelValues(c.Request.Method, route).Observe(time.Since(start).Seconds())
	})
}
```

生产入口启动时传入 `prometheus.DefaultRegisterer` 与 `prometheus.DefaultGatherer`；跑单元测试时则新建 `reg := prometheus.NewRegistry()` 并同时作为 `reg` 和 `gatherer` 传入，即可实现测试完全隔离。`c.FullPath()` 会返回诸如 `/api/orders/:id` 的路由模板，避免将实际订单号拆成无数条序列。

## 配置定时抓取

在本地运行 Prometheus，执行 `prometheus --config.file=prometheus.yml`（若 Prometheus 跑在 Docker 容器中抓取宿主机，需把目标从 `127.0.0.1:8080` 改为 `host.docker.internal:8080` 或同网络服务名）：

```yaml prometheus.yml
global:
  scrape_interval: 15s
  evaluation_interval: 15s
scrape_configs:
  - job_name: goticket-api
    static_configs:
      - targets: ["127.0.0.1:8080"]
```

应用只负责在 `/metrics` 被动暴露当前样本，Prometheus 按 `scrape_interval` 周期主动拉取。

## 在查询页核对三个数字

计算 `rate()` 时，**时间窗口必须大于等于 `2~4` 倍的 `scrape_interval`**（例如抓取间隔为 `15s` 时，窗口至少用 `[1m]` 或 `[5m]`），否则窗口内可能不足两个采样点而返回空结果。另外计算错误率时需注意 PromQL 的 `0 / 0` 行为：**如果分母值为 `0` 且分子补了 `vector(0)`，除法会算出 `NaN`** 污染面板和告警；给分母加上 `> 0` 过滤后，无流量时段才会干净地保持无数据。

```promql PromQL · 分条查询
# 1. 每条路由每秒请求数
sum by (method, route) (rate(http_requests_total{job="goticket-api"}[5m]))

# 2. 5xx 错误比例：分子无 5xx 时补 0，分母加 > 0 防止 0/0 返回 NaN
(sum(rate(http_requests_total{job="goticket-api",status=~"5.."}[5m])) or vector(0))
/ (sum(rate(http_requests_total{job="goticket-api"}[5m])) > 0)

# 3. 路由 P99，单位秒
histogram_quantile(0.99,
  sum by (le, route) (rate(http_request_duration_seconds_bucket{job="goticket-api"}[5m]))
)
```

先确认 `up{job="goticket-api"}` 为 `1`，再逐条执行查询。若窗口内共有 1000 次请求和 12 次 5xx，错误率约为 `0.012`（即 1.2%）。

## 验证抓取配置

如果接口已经正常返回请求，Prometheus 查询页却查不到样本，按配置、应用暴露与 Targets 状态三步排查：

```sh 抓取检查 · Bash
promtool check config prometheus.yml
curl -s http://127.0.0.1:8080/metrics | grep http_requests_total
# 在 Prometheus 运行后检查 Targets 抓取健康状态
curl -s 'http://127.0.0.1:9090/api/v1/targets?state=active'
```

`up` 为 `1` 却找不到业务指标时，通常是因为服务刚启动、尚未收到过任何业务请求（带标签的 `CounterVec` 在首次调用 `WithLabelValues` 前不会输出时间序列）。

## 容易忽略的细节

- P99 是根据累积桶线性插值估计的值，**不能把各实例的 P99 直接求算术平均**；必须先按 `le` 合并所有实例的桶速率，再调用 `histogram_quantile`。
- `/metrics` 端点会暴露接口路径与运行时统计，生产环境应通过防火墙、内网端口或反向代理限制外部公网访问。

## 官方参考

- [Prometheus · Go 应用指标接入](https://prometheus.io/docs/guides/go-application/)
- [Prometheus · 直方图与分位数实践](https://prometheus.io/docs/practices/histograms/)
- [Prometheus · 本地快速启动与配置](https://prometheus.io/docs/prometheus/latest/getting_started/)
