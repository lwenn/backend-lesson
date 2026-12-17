---
id: '3.3'
title: 多级缓存与异常防护
summary: 区分查不存在的场次、同一热点集中失效和大量键同时到期。对每一种情况设计独立实验。
---

## L1 + L2 多级缓存架构与三大异常对照

面对开票瞬间每秒数十万次的查询请求（如爆款场次详情），哪怕全走 Redis，单台缓存节点的千兆/万兆网卡也会迅速被打满。此时需在应用进程内存引入 **L1 本地缓存**，与 **L2 Redis 集群**组成多级防护：

```text L1 本地缓存 + L2 Redis 多级缓存请求流
请求 ──▶ L1 进程内缓存 (Ristretto/BigCache, 极短 TTL 如 10~30s)
           │ (Miss)
           ▼
         L2 Redis 集群 (较大 TTL + 随机抖动)
           │ (Miss / redis.Nil)
           ▼
         Singleflight 进程内合并 ──▶ 限流并发信号量 ──▶ PostgreSQL 数据库
```

使用多级缓存时，必须分清三种完全不同的缓存异常，避免用错药方：

| 异常类型 | 触发原因 | 常见误区 | 正确防护方案 |
| --- | --- | --- | --- |
| **缓存穿透** | 查询**根本不存在**的 ID（如恶意刷 `-1` 或随机 UUID），L1/L2 永远未命中直打 DB | 以为加 `singleflight` 就行（每个随机 ID 都不同，根本合并不了！） | 入口参数格式校验 + 缓存短时**空对象哨兵**（对重复恶意 ID 有效）+ 前置**布隆过滤器**（拦截大量不同随机 ID） |
| **缓存击穿** | **单个超级热点 Key** 过期瞬间，成千上万并发同时发现 Miss 冲向 DB | 只靠短 TTL 无法避免过期瞬间并发 | 使用 Go `singleflight` 让同进程同 Key 回源合并成 1 次 + 热点 Key 逻辑过期异步续期 |
| **缓存雪崩** | **大批 Key 在同一秒集体到期**，或 Redis 集群整片宕机 | 所有预热数据写死同一个固定 `TTL = 10m` | 基础 TTL 上增加随机抖动（`+ 0~60s`）+ L1 本地兜底 + DB 回源并发信号量保护与熔断降级 |

## 生产级防击穿与防穿透代码实现

编写 Go 缓存层代码时，有两个最容易踩的坑：
1. **不能把 Redis 网络超时误判成缓存 Miss**：必须严格用 `errors.Is(err, redis.Nil)` 区分“键确实不存在”和“Redis 连接故障”。后者一旦直接无限制放行回源，雪崩瞬间就会压垮数据库！
2. **用明确哨兵标记空对象，并在 `singleflight` 内部二次检查缓存**：防止队列里的并发协程重复读库，同时避免把内部空哨兵当成真实 JSON 返回给业务层。

```go internal/cache/singleflight.go
package cache

import (
	"bytes"
	"context"
	"errors"
	"math/rand/v2"
	"time"

	"github.com/redis/go-redis/v9"
	"golang.org/x/sync/singleflight"
)

var (
	ErrNotFound    = errors.New("resource not found")
	emptySentinel  = []byte("__EMPTY__")
)

type ProductCache struct {
	rdb *redis.Client
	sf  singleflight.Group
}

func (c *ProductCache) GetEvent(ctx context.Context, id string, loadFromDB func(context.Context) ([]byte, error)) ([]byte, error) {
	key := "event:detail:" + id

	// 1. 先查 L2 Redis，严格区分 redis.Nil 与底层网络错误
	val, err := c.rdb.Get(ctx, key).Bytes()
	if err == nil {
		if bytes.Equal(val, emptySentinel) {
			return nil, ErrNotFound
		}
		return val, nil
	}
	if !errors.Is(err, redis.Nil) {
		// Redis 出现连接或超时故障：生产环境应降级走有并发上限保护的 DB 通道或直接熔断
		return nil, err
	}

	// 2. 确定是缓存缺失，使用 Singleflight 合并同进程内同 Key 的并发回源
	res, err, _ := c.sf.Do(key, func() (any, error) {
		// 双重检查：上一个刚刚结束的请求可能已经顺手回填了 Redis
		if cached, retryErr := c.rdb.Get(ctx, key).Bytes(); retryErr == nil {
			if bytes.Equal(cached, emptySentinel) {
				return nil, ErrNotFound
			}
			return cached, nil
		}

		data, dbErr := loadFromDB(ctx)
		if dbErr != nil {
			return nil, dbErr
		}
		if len(data) == 0 {
			// 防缓存穿透：空对象哨兵仅缓存较短时间（如 60 秒）
			_ = c.rdb.Set(ctx, key, emptySentinel, 60*time.Second).Err()
			return nil, ErrNotFound
		}
		// 防缓存雪崩：10 分钟基础 TTL + 0~60 秒随机抖动
		ttl := 10*time.Minute + time.Duration(rand.IntN(60))*time.Second
		_ = c.rdb.Set(ctx, key, data, ttl).Err()
		return data, nil
	})
	if err != nil {
		return nil, err
	}
	return res.([]byte), nil
}
```

## 容易忽略的细节与练习

- **L1 本地缓存一致性与冷启动**：多实例使用 L1 缓存时，更新数据后可通过 Redis `Pub/Sub` 广播失效消息主动剔除各节点本地键，并保留短本地 TTL（如 30 秒）应对网络抖动漏收广播；滚动发布多台实例同时重启时，L1 命中率清零会瞬间把大量流量推向 L2 Redis，需做好预热或分批发布。
- **思考练习**：假如业务有 10 万 QPS，其中 8 万次命中 L1 本地缓存，剩余 2 万次中 L2 Redis 命中率为 90%。算一算最终打到数据库上的回源 QPS 是多少？如果全部 10 个应用实例在同一秒一起重启，会对 Redis 和 DB 造成什么冲击？

## 官方参考

- [Go pkg · singleflight 并发请求合并](https://pkg.go.dev/golang.org/x/sync/singleflight)
- [Go pkg · go-redis 客户端文档](https://pkg.go.dev/github.com/redis/go-redis/v9)
- [Redis · 客户端缓存与多级缓存模式](https://redis.io/docs/latest/develop/use/client-side-caching/)
