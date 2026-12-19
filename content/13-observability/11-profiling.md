---
id: '9.3'
title: k6 压测与 pprof 性能分析
summary: 使用 k6 开展在线并发压测，结合 Go pprof 火焰图实时定位 CPU 热点、堆内存与 Goroutine 泄漏。
---

## 从离线基准到在线并发压测

在前面的第 10 模块中，你已经用[CPU、堆与阻塞画像](#read/profiles)和[并发用户与到达率模型](#read/load-model)学过如何跑本地 `go test -bench` 与编写 `k6` 到达率脚本。本节把它们串联到**正在运行的 GoTicket 在线服务**上：先用 `k6` 阶梯加压找出吞吐拐点和 P99 抬升区间，再在同一压测窗口内抓取实时 `pprof` 火焰图定位根因。

动手前先明确要回答的问题（例如：吞吐从 `200 req/s` 提到 `400 req/s` 后，P99 为何从 `80ms` 飙到 `600ms`？）。固定读写比例、保持预热时间，每次只修改一处代码再重复压测。

## 独立端口暴露 `net/http/pprof`

千万不要图省事在主服务里直接写 `import _ "net/http/pprof"` 然后把主服务挂到 `http.DefaultServeMux`——`pprof` 的空白导入会自动向全局 `DefaultServeMux` 注册 `/debug/pprof/`，一旦业务也用了默认路由器，内部调用栈和环境变量就会暴露到公网业务端口！

正确做法是**单独新建一个 `http.NewServeMux()` 并只监听本机回环地址 `127.0.0.1:6060`**，手动注册 `pprof` 处理器，与业务端口完全物理隔离：

```go internal/observability/pprof.go
package observability

import (
	"log/slog"
	"net/http"
	"net/http/pprof"
)

// StartPprofServer 在独立回环地址启动调试采样端口，绝不污染业务路由或公网监听
func StartPprofServer() {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /debug/pprof/", pprof.Index)
	mux.HandleFunc("GET /debug/pprof/cmdline", pprof.Cmdline)
	mux.HandleFunc("GET /debug/pprof/profile", pprof.Profile)
	mux.HandleFunc("GET /debug/pprof/symbol", pprof.Symbol)
	mux.HandleFunc("GET /debug/pprof/trace", pprof.Trace)

	go func() {
		if err := http.ListenAndServe("127.0.0.1:6060", mux); err != nil {
			slog.Warn("pprof server stopped", slog.Any("err", err))
		}
	}()
}
```

## 动手验证：k6 施压与实时火焰图采样

先在第一个终端用 `k6` 沿用第 10 模块的 `arrival.js`（或直接对测试接口发起固定到达率压力）持续施压 60 秒，同时在第二个终端采集 30 秒 CPU Profile、堆分配与 Goroutine 堆栈：

```bash ops/profile.sh
# 终端 1：使用 k6 持续发压 60 秒（脚本见第 10 模块 arrival.js，也可覆盖环境变量调整速率）
k6 run --duration 60s --vus 50 arrival.js

# 终端 2：在压测平稳期采集 30 秒 CPU 性能剖析并打开交互式火焰图
go tool pprof -http=127.0.0.1:6061 http://127.0.0.1:6060/debug/pprof/profile?seconds=30

# 排查内存泄漏（查看当前仍在使用的堆内存分配排行）
go tool pprof -http=127.0.0.1:6061 http://127.0.0.1:6060/debug/pprof/heap

# 排查 Goroutine 泄漏（观察是否大量阻塞在 chan receive 或锁等待）
curl -s 'http://127.0.0.1:6060/debug/pprof/goroutine?debug=1' | head -n 40
```

两次使用 `-http=127.0.0.1:6061` 前，记得先按 `Ctrl+C` 关闭上一次 `pprof` Web UI 进程，避免端口占用。

## 从观测结果选择优化方向

| 压测现象 | 优先验证 | 常见优化方向 |
| --- | --- | --- |
| 同流量下延迟升高、CPU 很闲 | 调用链中最慢的 Span 与 Goroutine 状态 | 排查 SQL 慢查询、连接池借用等待、外部 HTTP 超时或锁竞争 |
| CPU 接近饱和（节流） | CPU Profile 火焰图宽平顶函数（flat/cum） | 优化高频 JSON 编解码、正则/反射、减少内存反复分配或扩副本 |
| 队列持续积压 | 生产速率、消费速率与下游吞吐容量 | 提升 Worker 并发度、加批量提交，保护下游并在网关层限流 |

如果吞吐停止增长但 CPU 利用率依然很低，通常不是计算瓶颈而是**等待瓶颈**（锁、连接池或下游响应），此时 CPU 火焰图会显得很“干净”，需要改看 Trace Span 与 `/debug/pprof/goroutine` 阻塞栈。

## 容易忽略的细节

- 上线或压测前务必分别请求业务端口（如 `:8080/debug/pprof/`）和调试端口（`127.0.0.1:6060/debug/pprof/`），确认业务端口返回 `404` 且 `6060` 未被暴露给公网负载均衡。
- CPU 采样和 Trace 采样自身会带来少许额外开销，每次只改动一个变量，按相同的并发参数、预热时长与统计窗口复测对照。

## 官方参考

- [Go · 性能诊断与 pprof 指南](https://go.dev/doc/diagnostics)
- [Go · net/http/pprof 包文档](https://pkg.go.dev/net/http/pprof)
- [Grafana k6 · 负载测试官方文档](https://grafana.com/docs/k6/latest/)
