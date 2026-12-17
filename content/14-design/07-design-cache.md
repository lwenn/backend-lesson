---
id: design-cache
title: 缓存故障下保护交易库
summary: Redis 抖动或宕机后，怎样避免海量详情流量直接打穿交易数据库？
---

## 先设数据库保护线与多层防护图

假定交易数据库承受极限为每秒 800 次查询，其中 **500 QPS 必须死守给下单事务和后台出票**，留给场次详情回源的上限只有 **300 QPS**。如果一次详情未命中需要查 2 条 SQL，每秒最多只允许放行 `150` 个未命中请求；在 5 个 API 副本下，每台副本的回源预算仅 `30 次/秒`（扩容到 10 个副本时必须按比例下调单机额度，或改用共享准入）。

当 Redis 发生抖动、超时或全部失效时，API 必须依靠**熔断降级 + `singleflight` 合并同键回源 + 信号量并发预算**三道防线守住数据库红线：

```text 缓存故障下的多层防护
[ 海量详情请求 (如热门场次 event=1) ]
        |
        v
[ 1. Redis 查询 ] --(命中)--> 直接返回
        | (超时 / 熔断跳过)
        v
[ 2. 本地兜底短缓存 / 降级静态摘要 ] --(命中/已降级)--> 快速返回 (容忍短暂旧余票)
        | (未命中，需回源 DB)
        v
[ 3. singleflight.Do("event:1") ] ---> 同机 1000 个相同场次请求合并为 1 次函数执行
        |
        v
[ 4. 信号量 Semaphore (如 max=30) ] --(抢占失败/超时)--> 立刻 Fail-Fast 返回 503/降级页
        | (拿到 DB 许可)
        v
[ 5. PostgreSQL 连接池 ]  (保护交易写入预算不受详情风暴挤压)
```

## Go singleflight 与信号量保护代码

下面的核心片段结合了 `singleflight.Group`（防止热门场次缓存击穿）与有界信号量 `sem`（防止大量**不同**场次同时失效导致穿透雪崩）：

```go service/event_detail.go · singleflight + 信号量保护
type EventService struct {
	sf  singleflight.Group
	sem chan struct{} // 例如 make(chan struct{}, 30)，限制单机同时回源 DB 的协程数
}

func (s *EventService) GetDetail(ctx context.Context, eventID int64) (*EventDetail, error) {
	// 先查 Redis；若 Redis 已触发熔断或超时，则进入受保护的回源路径
	if detail, ok := s.tryRedis(ctx, eventID); ok {
		return detail, nil
	}

	key := fmt.Sprintf("event:%d", eventID)
	v, err, _ := s.sf.Do(key, func() (any, error) {
		// 非阻塞或短超时抢占信号量，绝不让协程无限排队拖垮内存与连接池
		select {
		case s.sem <- struct{}{}:
			defer func() { <-s.sem }()
		case <-time.After(20 * time.Millisecond):
			return nil, ErrOverloaded // 外层返回 503 或静态降级数据
		case <-ctx.Done():
			return nil, ctx.Err()
		}
		return s.loadFromDB(ctx, eventID)
	})
	if err != nil {
		return nil, err
	}
	return v.(*EventDetail), nil
}
```

如果只用 `singleflight` 而不加信号量，同一场次（热点 Key）确实被合并了，但一旦黑客或批量爬虫同时请求 5,000 个不同 `eventID`（缓存穿透），`singleflight` 会为 5,000 个不同的 `key` 各自放行一次 `loadFromDB`，瞬间打满连接池。加上信号量与短暂负缓存/随机 TTL 抖动后，数据库压力被严格封顶。

## 案例推演：热门场次 vs 分散场次压测

在测试环境先预热缓存，随后切断 Redis 连接或注入 500ms 延迟，分别执行两轮压测：
1. **单热门场次压测**：观测 `singleflight` 合并次数与 DB 实际 SQL 次数（应远低于请求数）。
2. **海量随机/不存在场次压测**：观测信号量拦截返回的 `503` / 降级数，确认同时运行的真实下单接口（`POST /orders`）延迟未明显恶化。缓存恢复后，逐步放开预热速率而非一次性全量清零。

## 独立练习

为什么只用单一热门场次做故障压测，会严重高估缓存降级方案的保护效果？Redis 恢复连接后直接全量刷新所有 Key 有什么风险？

## 参考解答

单一热门场次会让 `singleflight` 合并掉 99% 以上的回源，掩盖“大量不同 Key 同时失效或恶意穿透”时打穿 DB 的风险，因此必须加测分散 Key 场景并配合信号量总预算与空值短缓存。Redis 刚恢复时若同时大批刷新全部热点 Key，相当于在故障刚结束时再制造一次并发回源风暴；应当按随机抖动延迟或分批限速逐步预热，同时监控命中率与交易接口 P99 延迟。

## 官方参考

- [Go · singleflight 并发合并包](https://pkg.go.dev/golang.org/x/sync/singleflight)
- [Go · semaphore 带权重信号量包](https://pkg.go.dev/golang.org/x/sync/semaphore)
