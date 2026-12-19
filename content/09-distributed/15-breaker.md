---
id: breaker
title: 熔断器与半开探测
summary: 画出 Closed / Open / Half-Open 三态转换图，使用 sony/gobreaker/v2 实现排除正常业务错误的生产级熔断器。
---

## 三态状态机与保护逻辑

当下游短信或第三方出票渠道已经严重故障、每次调用都必等 3 秒超时才返回时，即使调用方设置了超时和有限重试，大量请求依然会把自己的并发槽位和线程池占满。**熔断器（Circuit Breaker）**就像电路里的空气开关，一旦发现依赖故障率越线就主动跳闸，后续请求在几微秒内直接快速失败（Fail-Fast），等对方冷静恢复后再放行少量探测请求验证。

```text 熔断器三态状态机转换图
                  故障率/连续失败达到阈值
     ┌─── [Closed（关闭：正常放行统计）] ───┐
     │                                       ▼
     │ 探测全部成功                    [Open（打开：直接拒绝请求）]
     │                                       │
     └─── [Half-Open（半开：限量探测）] ◀──┘
              │               冷却 Timeout 到期后
              └─── 探测失败 ──▶ 重新跳回 Open（刷新冷却期）
```

引入熔断器最容易犯的错误是**把正常的业务拒绝（例如「余额不足」「库存已售罄」「参数错误 400」）也算进故障分子里**。当抢票高峰所有人都在抢最后 1 张票时，99% 的人都应该收到正常业务提示「已售罄」——这恰恰证明下游工作完全正常！如果把业务拒绝算成失败，熔断器会在最需要服务时错误跳闸。

## 用 sony/gobreaker/v2 排除业务错误

下面的 Go 示例演示如何使用 `github.com/sony/gobreaker/v2`：通过自定义 `IsSuccessful` 函数明确告诉熔断器，只有网络超时、连接拒绝、服务端 `5xx` 这类**基础设施故障**才计入失败统计，而 `ErrSoldOut` 等业务错误返回 `true`（不算作依赖故障）。保存为 `main.go`（需先 `go get github.com/sony/gobreaker/v2`）：

```go main.go
package main

import (
	"errors"
	"fmt"
	"time"

	"github.com/sony/gobreaker/v2"
)

var ErrSoldOut = errors.New("ticket sold out")

func main() {
	cb := gobreaker.NewCircuitBreaker[string](gobreaker.Settings{
		Name:        "ticket-provider",
		MaxRequests: 2,                // Half-Open 状态下最多放行 2 个探测请求
		Timeout:     10 * time.Second, // Open 状态持续 10 秒后切入 Half-Open
		ReadyToTrip: func(counts gobreaker.Counts) bool {
			// 至少采样 10 次且基础设施故障率 >= 50% 时跳闸
			if counts.Requests < 10 {
				return false
			}
			failureRatio := float64(counts.TotalFailures) / float64(counts.Requests)
			return failureRatio >= 0.5
		},
		IsSuccessful: func(err error) bool {
			// 正常的业务拒绝对熔断器来说代表下游健康，不计入失败次数
			return err == nil || errors.Is(err, ErrSoldOut)
		},
	})

	// 1. 连续触发 10 次正常业务“已售罄”：熔断器保持 Closed！
	for i := 0; i < 10; i++ {
		_, _ = cb.Execute(func() (string, error) {
			return "", ErrSoldOut
		})
	}
	fmt.Println("after business errors, state =", cb.State())

	// 2. 真实基础设施超时连续出现后，熔断器跳闸为 Open
	for i := 0; i < 10; i++ {
		_, _ = cb.Execute(func() (string, error) {
			return "", errors.New("upstream 504 timeout")
		})
	}
	fmt.Println("after infra failures, state =", cb.State())
}
```

同时注意两件事：第一，熔断器必须在整个依赖维度**全局共享一个实例**，如果每次请求都 `NewCircuitBreaker` 就永远累计不到失败样本；第二，熔断器在 `Half-Open` 放行探测请求时，如果业务是有副作用的写操作，依然必须携带幂等键并遵守[定时任务与外部依赖](#read/5.2)中的查单原则，绝不能用假成功去掩盖未知结果。

## 案例推演

某统计窗口共 100 次调用下游结果：30 次余额不足（业务错误）、6 次连接失败、4 次请求超时、60 次成功。规则约定最小样本 20 次、基础设施故障占比超过 20% 跳闸：
- 若严格排除业务错误（或把总请求 `100` 作为分母、仅将 `6 + 4 = 10` 次基础设施错误作为分子），故障率为 `10%`（或 `10 / 70 ≈ 14.3%`），均未达到 20% 阈值，**熔断器保持 Closed**。
- 如果错误地把 30 次余额不足也算成分子，占比变成 `40%`，就会导致误熔断。

## 独立练习

如果刚进入新统计窗口只收到 1 次请求且恰好超时失败（故障率 100%），熔断器应该立刻跳闸吗？熔断器打开后如何避免排障指标把「本地熔断拒绝」和「真实下游超时」混为一谈？

## 参考解答

不应该立刻跳闸，必须通过 `counts.Requests >= minSamples`（例如最小采样 10 或 20 次）或连续失败次数阈值过滤掉低样本噪声。排障监控指标应按状态码或错误类型打标：将 `gobreaker.ErrOpenState`（本地快速拒接）单独统计为 `circuit_open_rejected`，与真正发往对端产生的 `upstream_timeout` / `5xx` 分开计算，方便确认下游何时真正恢复。

## 官方参考

- [sony/gobreaker · Go 熔断器库源码与文档](https://github.com/sony/gobreaker)
- [Martin Fowler · 熔断器模式（Circuit Breaker）](https://martinfowler.com/bliki/CircuitBreaker.html)
