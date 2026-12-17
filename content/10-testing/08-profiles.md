---
id: profiles
title: CPU、堆与阻塞画像
summary: CPU 不高但 P99 翻倍，为什么 CPU 火焰图没找到原因？
---

## 采样口径决定你能看见什么

> 工作目录：在 GoTicket 工程根目录针对 `internal/ticket` 的基准采样，并在 `examples/booking` 下采集阻塞与互斥锁画像。

当接口总耗时 `200ms`，其中 `180ms` 花在等数据库连接池或互斥锁上，Goroutine 处于休眠状态并不占用 CPU。此时跑一张 CPU Profile，占比最大的函数可能只是剩下 `20ms` 里的 JSON 序列化——就算把 JSON 序列化优化到零耗时，也抢不回那 `180ms` 的等待。因此不同瓶颈必须用对应口径的 Profiler：

| 画像类型 | 采样指标 | 回答的核心问题 | 常见误区 |
| --- | --- | --- | --- |
| CPU (`-cpuprofile`) | 正在 CPU 上执行指令的调用栈 | 算力都花在哪些计算函数？ | 看不见 Sleep、网络 IO 和锁等待耗时 |
| 堆内存 (`-memprofile`) | 累计分配（`alloc_space`）与当前存活（`inuse_space`） | 谁在频繁触发 GC？谁在泄漏对象？ | 只看 `inuse_space` 会漏掉“瞬时大分配” |
| 阻塞 (`-blockprofile`) | 在 channel、互斥锁等同步原语上阻塞的时间 | 协程到底卡在哪里等谁？ | 默认采样关闭或阈值高，短等可能未采样 |
| 互斥锁 (`-mutexprofile`) | 因锁竞争导致其他协程等待的**持锁时间** | 谁一直占着锁不放手？ | 归因于**解锁那一方**的调用栈，而非等锁那一方 |

阅读 `pprof` 的 `top` 列表时要分清两个列：`flat` 是函数**自身代码**直接消耗（不含内部调用的子函数），`cum`（Cumulative）则是**函数自身加上它调用的所有子函数**的累计消耗。

## 动手验证：离线基准剖析与交互式火焰图

承接上一课有真实内存分配的 `BenchmarkOrderEncode` 和 `BenchmarkFormatSeats`，在 GoTicket 根目录直接生成 CPU 与堆内存样本，并用 Web 火焰图查看热点：

```sh 在 GoTicket 根目录采集 CPU 与内存画像
go test ./internal/ticket -run '^$' -bench 'Benchmark(OrderEncode|FormatSeats)' \
  -cpuprofile cpu.out -memprofile mem.out

# 1. 命令行查看 CPU 热点（按自身耗时或累计耗时排序）
go tool pprof -top cpu.out

# 2. 查看累计内存分配（排查高频 GC 压力）vs 当前存活堆（排查内存泄漏）
go tool pprof -top -sample_index=alloc_space mem.out
go tool pprof -top -sample_index=inuse_space mem.out

# 3. 启动交互式 Web UI，在浏览器查看 Flame Graph（火焰图）与调用图
go tool pprof -http=127.0.0.1:6060 cpu.out
```

如果要排查高并发抢票时“CPU 不高却大量排队”的问题，进入 `examples/booking` 目录运行并发测试，加上 `-blockprofile` 和 `-mutexprofile` 采集同步阻塞与互斥锁争用画像：

```sh 在 examples/booking 目录采集阻塞与锁争用画像
go test -run TestRush -count=50 -blockprofile block.out -mutexprofile mutex.out
go tool pprof -top block.out
go tool pprof -top mutex.out
```

在 `mutex.out` 的输出里，你会看到样本主要归因在 `(*Store).Reserve` 的 `Unlock` 路径附近——它准确指出了“持有 `s.mu` 的这段代码让其他 99 个买家等得最久”。

## 与模块 12 线上剖析的分工

本课演示的是**开发测试期离线剖析**：借助 `go test` 对单个模块或基准函数做隔离采样，用来消灭局部热点分配与锁争用。而进入 [模块 12 压测与剖析课](#read/9.3) 后，面对的是包含 HTTP、数据库、Redis 和消息队列的完整运行期系统：届时会在独立隔离端口（`127.0.0.1:6060/debug/pprof`）上，一边用 `k6` 施加混合流量压测，一边做**线上运行期剖析**，并结合 Trace 链路把“CPU 计算热点”与“外部数据库/连接池排队”彻底剥离开。

## 独立练习

如果分布式链路追踪显示请求有 `180ms` 卡在获取数据库连接，而真实 SQL 执行只花了 `5ms`，此时该收集什么信息排查，只跑 `cpu.out` 有用吗？

## 参考解答

只跑 `cpu.out` 没有用，因为等待连接池的 `180ms` 里协程在休眠，几乎不消耗 CPU。应先检查 `pgxpool` 的最大连接数配置、连接借出后是否夹杂了慢 HTTP 调用或长事务未提交、以及是否存在未关闭的结果集游标导致连接归还缓慢；同时可通过 `-blockprofile` 或运行时 `pprof/block`、连接池等待指标量化等待分布。

## 官方参考

- [Go · Profiling Go Programs（pprof 实战）](https://go.dev/blog/pprof)
- [Go · 诊断工具总览](https://go.dev/doc/diagnostics)
