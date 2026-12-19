---
id: retry-budget
title: 重试放大与随机退避
summary: 看清多层重试相乘引发的 27 倍雪崩放大，掌握指数退避 Full Jitter 公式与全局重试预算控制。
---

## 重试相乘如何制造雪崩

网络偶发抖动时，调用方重试一次往往能成功；但如果在微服务调用链里**每一层都各自配置了「失败重试 3 次」**，一旦最底层数据库抖动变慢，总请求量就会呈指数级放大：

```text 三层链路各重试 3 次引起的 27 倍放大树
  API 网关（尝试 3 次）
     ├── 订单服务（每次触发 3 次）= 3 × 3 = 9 次
     │      └── 库存服务（每次触发 3 次）= 9 × 3 = 27 次打向数据库！
```

最致命的是，这 **27 倍的额外流量恰好发生在数据库最脆弱、快要撑不住的时刻**，直接把原本几秒就能自愈的小抖动推成彻底雪崩，而且外层超时放弃时，底层可能还在傻傻执行早就无人认领的旧请求。因此工程上要守住一条铁律：**只由最靠近业务且理解幂等语义的入口/调用方统一重试，中间层默认关闭盲目重试**。

## 指数退避 + Full Jitter 公式与 Go 实现

即便只有单层重试，如果 1000 个请求在同一毫秒失败并全部按固定等待 `100ms → 200ms → 400ms` 重试，它们会在第 100ms 再次齐刷刷同时砸向下游（惊群效应）。为此必须加入**完全随机抖动（Full Jitter）**：

```text 指数退避 + Full Jitter 公式
  sleep = rand(0, min(cap, base * 2^attempt))
```

同时，每次发起下一次重试前，必须检查外部传入的 `ctx.Deadline()`：**如果「随机退避时间 + 预计单次执行耗时」已经超过剩余截止时间，就应该直接放弃，不要再做注定超时的无用功**。

```go internal/retry/backoff.go · Full Jitter 退避与剩余时间校验
package retry

import (
	"context"
	"math/rand/v2"
	"time"
)

// BackoffDelay 按指数退避 + Full Jitter 计算本轮等待时长
func BackoffDelay(attempt int, base, capDelay time.Duration) time.Duration {
	maxWait := base << attempt
	if maxWait <= 0 || maxWait > capDelay {
		maxWait = capDelay
	}
	// Full Jitter: 在 [0, maxWait) 之间均匀随机取样
	return time.Duration(rand.Int64N(int64(maxWait)))
}

// ShouldRetry 检查剩余截止时间是否足够完成下一轮“等待 + 预计耗时”
func ShouldRetry(ctx context.Context, sleep, estExec time.Duration) bool {
	deadline, ok := ctx.Deadline()
	if !ok {
		return true
	}
	return time.Until(deadline) > sleep+estExec
}
```

## 全局重试预算（Retry Budget）

抖动（Jitter）只是把重试请求在时间轴上打散了，**并没有减少总重试请求数量**。如果下游依赖已经彻底宕机（100% 失败），单靠退避依然会让整体流量翻倍（例如 100% 正常流量 + 200% 重试流量）。

大厂通用做法是在客户端引入**全局重试预算**：通过一个滑动窗口统计过去一段时间（如 10 秒）的请求量，规定**所有并发请求发出的重试总次数不得超过正常请求量的固定比例（例如 10%~20%）**，外加一个允许少量突发探测的保底额度。一旦重试比例耗尽预算，客户端立刻停止重试直接快速失败，把下游从重试风暴中救出来。

## 独立练习

1. 如果 4 层调用链每层各配置「最多执行 3 次（1 次首调 + 2 次重试）」，最坏情况下底层存储会收到多少次请求？
2. 某接口距离 Context 截止时间还剩 `120ms`，预计下游单次执行需要 `100ms`，本轮随机抽到的 `sleep` 为 `40ms`，应当继续等待并重试吗？对于「参数错误」或「库存已售罄」错误呢？

## 参考解答

1. `3 × 3 × 3 × 3 = 81` 次。
2. `40ms + 100ms = 140ms > 120ms`，在发起请求前就已经注定赶不上截止时间，应当直接终止并返回超时，把连接和下游算力留给还有希望成功的请求。对于参数校验错误（`400`）和明确的业务拒绝（如已售罄），属于确定性失败，绝不能进入通用重试循环；对于写操作超时，重试前应先核对幂等记录。

## 官方参考

- [AWS Builders' Library · 超时、重试与抖动退避](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/)
