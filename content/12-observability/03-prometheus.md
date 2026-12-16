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

读中间件时沿 c.Next 前后看。开始时保存时刻，处理结束后读取状态码与路由模式。访问订单 42 和 43 都应归入同一条模板路径，避免每张订单都生成一组新的时间序列。耗时以秒记录，因此 200 毫秒会写为 0.2。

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

应用只负责在 /metrics 暴露当前样本，Prometheus 按周期主动读取。在容器中运行 Prometheus 时，127.0.0.1 指向采集器自身。要根据实际网络改成能访问到的 API 地址，确认从采集器所在环境发请求也能拿到样本。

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

先看抓取目标健康，再看单位时间的请求数。若一个窗口有 1000 个请求和 12 个 5xx，错误率约为 1.2%。计算 P99 时保留桶上界 le，合并相同路由的各实例桶，再寻找累计达到 99% 的位置。

## 验证抓取配置

如果能从终端访问接口，但 Prometheus 中没有样本，先查配置、目标地址和服务监听端口。下列命令在安装了 Prometheus 工具的本机执行。

```sh 抓取检查 · Bash
promtool check config prometheus.yml
curl -s http://127.0.0.1:8080/metrics | grep http_requests_total
# 另一个终端启动服务后检查 Targets
curl -s 'http://127.0.0.1:9090/api/v1/targets?state=active'
```

目标列表没有该服务时查配置是否加载。目标存在但显示 down 时看最后一次抓取错误。up 为 1 却找不到某个业务指标时，核对应用是否处理过相应的路由和标签组合。带标签的计数器可能还没有创建该组样本。

## 容易忽略的细节

- P99 是由桶分布估计的，不能平均各实例的 P99。标签只用有限取值，避免原始订单号、用户 ID 和 Trace ID。限制 /metrics 的访问范围。
- 设实例 A 处理一万次请求，实例 B 只处理十次。直接平均两个分位数会让它们拥有相同权重。对于边界相同的经典直方图，先按 le 合并各桶的增长速率，再对合并后的分布计算分位数。

## 官方参考

- [Prometheus · Go 接入](https://prometheus.io/docs/guides/go-application/)
- [直方图与分位数](https://prometheus.io/docs/practices/histograms/)
- [Prometheus · 本地启动](https://prometheus.io/docs/prometheus/latest/getting_started/)
