---
id: '3.3'
title: 多级缓存与异常防护
summary: 区分查不存在的场次、同一热点集中失效和大量键同时到期。对每一种情况设计独立实验。
---

## L1 + L2 多级缓存与三大异常防护

面对极高 QPS 的热点数据（如秒杀商品详情、全局配置），即使访问 Redis 也会打满网卡带宽。此时引入 **L1 本地内存缓存（如 Ristretto / BigCache）+ L2 Redis**：请求先查本机内存，未命中再查 Redis，最后回源 DB。同时必须防住三大经典异常：**缓存穿透**（查不存在的 ID → 缓存短时 Null 值或前置布隆过滤器）、**缓存击穿**（单个热点 Key 过期瞬间高并发打穿 DB → 使用 Go `singleflight` 合并并发回源请求）、**缓存雪崩**（大量 Key 同时过期 → 在基础 TTL 上增加随机抖动值）。

跟踪 100 个同时到达的请求。若都查同一个过期场次，singleflight 可让同一进程内重叠的请求共享一次加载结果。若每个请求的场次编号都不同，就没有可合并的工作。缓存空结果只能帮助重复查询相同的不存在编号。若许多真实场次恰好同时到期，应该把到期时刻打散并限制回源并发。

```go internal/cache/singleflight.go
package cache

import (
	"context"
	"math/rand"
	"time"

	"github.com/redis/go-redis/v9"
	"golang.org/x/sync/singleflight"
)

type ProductCache struct {
	rdb *redis.Client
	sf  singleflight.Group // 同一进程内，相同 Key 的并发回源请求只放行 1 个到 DB
}

func (c *ProductCache) GetProduct(ctx context.Context, id string, loadFromDB func() ([]byte, error)) ([]byte, error) {
	key := "product:" + id

	// 1. 查 Redis
	val, err := c.rdb.Get(ctx, key).Bytes()
	if err == nil {
		return val, nil
	}

	// 2. 未命中时，使用 Singleflight 防缓存击穿
	res, err, _ := c.sf.Do(key, func() (any, error) {
		data, dbErr := loadFromDB()
		if dbErr != nil {
			return nil, dbErr
		}
		if data == nil {
			// 防缓存穿透：空结果缓存 60 秒
			_ = c.rdb.Set(ctx, key, "null", 60*time.Second).Err()
			return []byte("null"), nil
		}
		// 防缓存雪崩：基础 10 分钟 + 0~60 秒随机抖动
		ttl := 10*time.Minute + time.Duration(rand.Intn(60))*time.Second
		_ = c.rdb.Set(ctx, key, data, ttl).Err()
		return data, nil
	})
	if err != nil {
		return nil, err
	}
	return res.([]byte), nil
}
```

这段代码把所有 Redis 读取错误都接到了回源逻辑。实际接入时应区分 redis.Nil 和连接错误。前者可以按普通缺失加载，后者可能意味着整个缓存不可用。此时要限制总回源并发，单靠合并相同键无法保护数据库。还应在合并函数内再次检查缓存，以免上一个请求已经完成回填。

## 热 Key 与大 Key 治理

大 Key 要看值的字节数、操作复杂度和网络开销，避免一次性读取超大集合。热 Key 要看访问集中度。使用 LFU 策略时可用 redis-cli --hotkeys 辅助采样，结合业务埋点验证。singleflight 只合并同进程内的同键请求。

假设 10 万次请求里，8 万次命中本地缓存，余下 2 万次中又有 1.8 万次命中 Redis。即便第二层命中率是 90%，数据库仍会收到 2000 次请求。某一批实例同时重启时，本地命中率突然降为零，因此发布时也要关注 Redis 和数据库的瞬时负载。

## 容易忽略的细节

- 使用 L1 本地缓存时，多实例间的数据一致性可通过 Redis Pub/Sub 广播失效消息来通知各节点主动剔除本地缓存，并设置较短的本地 TTL（如 30 秒）兜底。
- 假设节点 B 在广播期间重启了订阅连接，它就可能错过这次更新。让 B 在订阅恢复后继续读取同一个键，记录最后一次读到旧值的时间，用这个时间衡量本地过期策略是否符合业务要求。

## 官方参考

- [Redis · 内存淘汰](https://redis.io/docs/latest/develop/reference/eviction/)
- [Redis · 持久化](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/)
