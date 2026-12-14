---
id: prom
title: Prometheus 埋点与 PromQL
summary: 给 Gin 接口记录请求次数和耗时分布，再从原始时间序列算出吞吐、错误率和 P99。
---

## 定义可聚合的指标

Counter 记录累计请求，Gauge 表示当前排队数等可增可减的量，经典 Histogram 按累积桶统计耗时。下面的 Go 文件可以作为独立包。用 go get 安装 gin 和 prometheus/client_golang 的对应包。

```go internal/metrics/http.go
package metrics

import (
    "strconv"
    "time"
    "github.com/gin-gonic/gin"
    "github.com/prometheus/client_golang/prometheus"
    "github.com/prometheus/client_golang/prometheus/promhttp"
)

func Attach(r *gin.Engine) {
    req := prometheus.NewCounterVec(prometheus.CounterOpts{
        Name: "http_requests_total", Help: "Completed API requests",
    }, []string{"route", "status"})
    dur := prometheus.NewHistogramVec(prometheus.HistogramOpts{
        Name: "http_request_duration_seconds", Help: "Request duration",
        Buckets: []float64{.01, .025, .05, .1, .2, .3, .5, 1, 2, 5},
    }, []string{"route"})
    prometheus.MustRegister(req, dur)
    r.GET("/metrics", gin.WrapH(promhttp.Handler()))
    r.Use(func(c *gin.Context) {
        start := time.Now()
        c.Next()
        route := c.FullPath()
        if route == "" { route = "unmatched" }
        status := strconv.Itoa(c.Writer.Status())
        req.WithLabelValues(route, status).Inc()
        dur.WithLabelValues(route).Observe(time.Since(start).Seconds())
    })
}
```

## 配置定时抓取

在 API 进程中对同一默认注册表只调用一次 metrics.Attach(r)，在注册业务路由前调用。让 Prometheus 和 Go 在同一台主机上运行，执行 `prometheus --config.file=prometheus.yml`。容器部署时把目标换成可达的服务名。

```yaml prometheus.yml
global:
  scrape_interval: 15s
  evaluation_interval: 15s
scrape_configs:
  - job_name: goticket-api
    static_configs:
      - targets: ["127.0.0.1:8080"]
```

## 在查询页核对三个数字

请求 /healthz 或业务路由几分钟。先查 `up{job="goticket-api"}` 是否为 1，再逐条运行。rate 先处理单序列重置，再进行跨实例聚合。经典直方图算分位数时保留 le，结果单位为秒。

```promql PromQL · 分条查询
# 每条路由每秒请求数
sum by (route) (rate(http_requests_total{job="goticket-api"}[5m]))

# 5xx 比例，分子没有 5xx 时补零。无流量时应视为无样本
(sum(rate(http_requests_total{job="goticket-api",status=~"5.."}[5m])) or vector(0))
/ sum(rate(http_requests_total{job="goticket-api"}[5m]))

# 路由 P99，单位秒
histogram_quantile(0.99,
  sum by (le, route) (rate(http_request_duration_seconds_bucket{job="goticket-api"}[5m]))
)
```

## 验证抓取配置

如果能从终端访问接口，但 Prometheus 中没有样本，先查配置、目标地址和服务监听端口。下列命令在安装了 Prometheus 工具的本机执行。

```sh 抓取检查 · Bash
promtool check config prometheus.yml
curl -s http://127.0.0.1:8080/metrics | grep http_requests_total
# 另一个终端启动服务后检查 Targets
curl -s 'http://127.0.0.1:9090/api/v1/targets?state=active'
```

## 容易忽略的细节

- P99 是由桶分布估计的，不能平均各实例的 P99。标签只用有限取值，避免原始订单号、用户 ID 和 Trace ID。限制 /metrics 的访问范围。

## 官方参考

- [Prometheus · Go 接入](https://prometheus.io/docs/guides/go-application/)
- [直方图与分位数](https://prometheus.io/docs/practices/histograms/)
- [Prometheus · 本地启动](https://prometheus.io/docs/prometheus/latest/getting_started/)
