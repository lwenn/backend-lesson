---
id: fanout
title: 并行调用与尾延迟放大
summary: 推导多分支扇出下的尾延迟概率放大公式，用 errgroup 实现可选分支降级，并理解对冲请求（Hedged Requests）。
---

## 为什么 10 个 99% 达标的依赖合起来却慢了近 10 倍

假设场次详情页需要并行请求 10 个相互独立的微服务（场次信息、实时价格、余票数、演出介绍、评论、推荐场次……），每个服务的 `P99` 都在 `100ms` 以内（即单次调用有 99% 概率按时返回，只有 1% 概率慢于 100ms）。直觉上大家以为页面整体也有 99% 概率在 100ms 内返回，但数学概率并不是这样算的：

```text 10 分支扇出（Fan-out）尾延迟放大推导
  10 个独立分支全部 <= 100ms 的概率 = 0.99 ^ 10 ≈ 0.9044 (90.44%)
  至少有 1 个分支慢于 100ms 的概率  = 1 - (1 - 0.01)^10 ≈ 0.0956 (约 9.6%！)
```

只要页面必须等全部 10 个分支都返回才能渲染，原本 1% 的长尾慢请求概率被放大到了 **9.6%**（几乎每 10 次打开就有 1 次卡顿！）。更糟的是，如果这 10 个服务底层共享同一台数据库或缓存节点，一次 GC 抖动会让它们**相关性同时变慢**，实际长尾比例还会比独立估算更高。

## 用 errgroup 做必需与可选分支降级

压低扇出尾延迟最立竿见影的工程手段是**区分「必需分支」与「可选分支」**：
- **必需分支**（如场次核心信息、实时价格）：使用 `golang.org/x/sync/errgroup` 并发拉取，只要任一必需分支失败，整个 `gctx` 立即取消剩余调用，避免白等。
- **可选分支**（如猜你喜欢推荐、热门评价）：给它分配一个更短的独立超时预算（如 `60ms`），超时或报错时吞掉错误、降级返回空切片，**绝不拖垮核心页面的渲染速度**。

```go internal/ticket/detail.go · errgroup 核心并发 + 可选分支短超时降级
package ticket

import (
	"context"
	"time"

	"golang.org/x/sync/errgroup"
)

type DetailView struct {
	Event       string
	PriceCents  int64
	Recommends  []string // 可选降级字段
}

func LoadDetail(ctx context.Context) (*DetailView, error) {
	ctx, cancel := context.WithTimeout(ctx, 150*time.Millisecond)
	defer cancel()

	g, gctx := errgroup.WithContext(ctx)
	var view DetailView

	// 1. 必需分支 A：场次信息
	g.Go(func() error {
		event, err := fetchEvent(gctx)
		if err != nil {
			return err
		}
		view.Event = event
		return nil
	})

	// 2. 必需分支 B：价格信息
	g.Go(func() error {
		price, err := fetchPrice(gctx)
		if err != nil {
			return err
		}
		view.PriceCents = price
		return nil
	})

	// 3. 可选分支 C：推荐列表（单独 60ms 短超时，失败或超时仅降级为空，不返回 error）
	g.Go(func() error {
		recCtx, recCancel := context.WithTimeout(gctx, 60*time.Millisecond)
		defer recCancel()
		recs, err := fetchRecommends(recCtx)
		if err == nil {
			view.Recommends = recs
		}
		return nil
	})

	if err := g.Wait(); err != nil {
		return nil, err
	}
	return &view, nil
}
```

## 对冲请求（Hedged Requests）

对于那些既不能跳过降级、又分布了多个无状态副本的**幂等读请求**，Google 在《The Tail at Scale》中提出了非常经典的**对冲请求（Hedged Requests）**技术：
1. 发送第 1 次读请求给副本 A，同时启动一个设定为该服务 `P95` 耗时（例如 `25ms`）的计时器。
2. 95% 的情况下，副本 A 在 25ms 内就返回了，直接取消计时器，完全不产生额外流量。
3. 只有当超过 25ms 仍未收到响应时，才立即向另一个健康副本 B 发送第 2 次备份读请求，随后**谁先回来就取谁的结果，并立刻取消另一路请求**。

对冲请求只需付出约 **5% 的额外读请求成本**，却能把因为单机偶发 GC、网络丢包引起的 `P99` / `P999` 尾延迟削减一个数量级。切记：**对冲请求只适用于严格只读或绝对幂等的查询操作，且在全局系统过载时必须自动关闭**。

## 独立练习

把 10 个分支重构后，只有「场次信息」和「价格」2 个分支是必需的，其余 8 个可选分支都可以超时降级。若必需分支各自仍保持 `99%` 按时完成且相互独立，核心路径按时返回的概率能提升到多少？

## 参考解答

只有 2 个必需分支时，核心路径全部按时完成的概率为 `0.99 × 0.99 = 98.01%`（超时率从原来的约 `9.6%` 骤降到 `1.99%`）。在主请求完成或必需分支失败时，及时借助 `context` 取消多余在途协程，同时控制扇出并发度，防止一次前端页面刷新瞬间炸出过多连接池竞争。

## 官方参考

- [Google Research · The Tail at Scale（尾延迟经典论文）](https://research.google/pubs/the-tail-at-scale/)
- [Go 扩展库 · golang.org/x/sync/errgroup 并发控制文档](https://pkg.go.dev/golang.org/x/sync/errgroup)
