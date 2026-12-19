---
id: benchmark
title: 基准测试与分配开销
summary: 同一个票据处理函数两次耗时差了 5%，是否值得改写？
---

## 先稳定输入与消除环境偏差

> 工作目录：在 GoTicket 工程根目录操作，基准测试位于 `internal/ticket/receipt_bench_test.go`。

Go 的 `testing.B` 会自动调整迭代次数 `b.N`，让单轮测量持续足够长时间，再算出每次调用的耗时（`ns/op`）。如果测试一个会消耗库存的纯函数却忘了每轮重置，第一次扣完后后续全在走售罄快速失败路径；如果只测几纳秒的整数加减，又很容易被编译器内联或常量折叠优化掉。

写好可靠的微基准（Microbenchmark）要遵循四个原则：

- **`b.ReportAllocs()`**：同时输出每次调用分配的字节数（`B/op`）与分配次数（`allocs/op`），高并发下堆分配往往比几纳秒 CPU 更容易推高 GC 停顿。
- **`b.ResetTimer()`**：在循环前构造好样本切片或订单结构，再重置计时器，避免把一次性准备开销算进单次操作。
- **包级 `sink` 变量**：把函数返回值赋给导出的或包级变量，防止编译器发现结果未被使用而触发死代码消除（DCE）。
- **多轮分布与 `benchstat`**：单次跑出 5% 差距可能是系统后台噪声，必须用 `-count=10` 采样并通过 `benchstat` 看 p-value 统计显著性。

## 动手验证：订单序列化与拼接分配对比

下面对比“循环字符串 `+` 拼接”与“`strings.Builder` 拼接”32 个座位号，以及订单回执 JSON 序列化的真实内存分配开销：

```go internal/ticket/receipt_bench_test.go
package ticket

import (
	"encoding/json"
	"strings"
	"testing"
)

type OrderReceipt struct {
	OrderID     int64  `json:"order_id"`
	EventTitle  string `json:"event_title"`
	UserEmail   string `json:"user_email"`
	AmountCents int64  `json:"amount_cents"`
}

// 包级 sink 变量防止编译器认为返回值无用而把被测调用直接消除。
var (
	sinkBytes []byte
	sinkStr   string
)

func FormatSeatsConcat(seats []string) string {
	var out string
	for _, s := range seats {
		out += s + ","
	}
	return out
}

func FormatSeatsBuilder(seats []string) string {
	var b strings.Builder
	for _, s := range seats {
		b.WriteString(s)
		b.WriteByte(',')
	}
	return b.String()
}

func BenchmarkOrderEncode(b *testing.B) {
	r := OrderReceipt{
		OrderID:     100042,
		EventTitle:  "上海夏夜爵士音乐会",
		UserEmail:   "buyer@example.com",
		AmountCents: 19900,
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		data, err := json.Marshal(r)
		if err != nil {
			b.Fatal(err)
		}
		sinkBytes = data
	}
}

func BenchmarkFormatSeats(b *testing.B) {
	seats := make([]string, 32)
	for i := range seats {
		seats[i] = "seat-A1"
	}
	b.Run("concat", func(b *testing.B) {
		b.ReportAllocs()
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			sinkStr = FormatSeatsConcat(seats)
		}
	})
	b.Run("builder", func(b *testing.B) {
		b.ReportAllocs()
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			sinkStr = FormatSeatsBuilder(seats)
		}
	})
}
```

在 GoTicket 根目录运行基准，注意用 `-run '^$'` 跳过普通单元测试，避免普通用例输出干扰计时：

```sh 运行基准测试并对比两轮样本
go test ./internal/ticket -run '^$' -bench 'Benchmark(OrderEncode|FormatSeats)' -count=10 > old.txt
# 修改优化实现（例如给 strings.Builder 加上 b.Grow(len(seats)*8)）后重跑
go test ./internal/ticket -run '^$' -bench 'Benchmark(OrderEncode|FormatSeats)' -count=10 > new.txt
go install golang.org/x/perf/cmd/benchstat@latest
benchstat old.txt new.txt
```

观察 `FormatSeats/concat` 与 `FormatSeats/builder` 的对比：`concat` 每轮都会把前面已经拼好的字符串重新拷贝一遍，产生超过 30 次堆分配与数千字节分配；改用 `strings.Builder` 后分配次数与耗时都会大幅下降。

阅读 `benchstat` 输出时重点关注最后一列的 **`p=...`**（p-value）与 **`n=...`**（样本数）：只有当 `p < 0.05` 时，才能认为前后两次修改带来的性能变化在统计学上显著；若看到 `-4.80% (p=0.42 n=10)`，说明这 5% 的差异完全可能只是 CPU 降频或后台进程波动引起的噪声，不值得为了它引入复杂代码。

## 独立练习

运行 `go test ./internal/ticket -run '^$' -bench BenchmarkOrderEncode -count=10`。为什么单次序列化 `200 ns/op`（理论上每秒几百万次）的结果不能直接换算成线上 HTTP 下单接口的吞吐量？

## 参考解答

微基准只在内存里测单个纯函数的 CPU 与分配，排除了网络序列化外层的 HTTP 解析、中间件、数据库连接池等待、行锁竞争、日志写盘以及事务网络往返。真实下单接口的耗时主力通常是数据库与网络 IO，而不是内存里省下的几十纳秒。

## 官方参考

- [Go · testing.B 基准测试文档](https://pkg.go.dev/testing#hdr-Benchmarks)
- [Go · benchstat 统计对比工具](https://pkg.go.dev/golang.org/x/perf/cmd/benchstat)
