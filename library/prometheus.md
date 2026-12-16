---
name: Prometheus
category: 测试与可观测性
level: 必修
summary: 记录低基数时间序列并通过 PromQL 聚合。
repo: https://github.com/prometheus/prometheus
docs: https://pkg.go.dev/github.com/prometheus/client_golang/prometheus
related:
- prom
- metrics-types
- burn-rate
---

## 在 GoTicket 中的职责

每个注册表只注册一次指标。计数使用稳定名称和有限标签，耗时直方图按 SLO 选择桶边界。实例重启后先计算 rate 再跨实例汇总。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/prometheus/client_golang/prometheus
go doc github.com/prometheus/client_golang/prometheus
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"github.com/prometheus/client_golang/prometheus"
)

func main() {
	r := prometheus.NewRegistry()
	c := prometheus.NewCounter(prometheus.CounterOpts{Name: "ticket_issued_total", Help: "Issued tickets."})
	r.MustRegister(c)
	c.Inc()
	families, err := r.Gather()
	if err != nil {
		panic(err)
	}
	fmt.Println(families[0].GetName(), families[0].Metric[0].GetCounter().GetValue())
}
```

自建注册表只包含这里注册的计数器。一次 Inc 后应看到 `ticket_issued_total 1`，再增加一次就变成 2。Gather 读取的是当前进程的累计值，重启后会从头开始。要观察每秒出票量，需要让 Prometheus 连续采集多个样本并计算 rate。

## 选型与排错

接入 HTTP 时使用同一 registry 创建暴露端点。若抓取正常却看不到自定义指标，优先排查注册与暴露是否用了不同对象。
