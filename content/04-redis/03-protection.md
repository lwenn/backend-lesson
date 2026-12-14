---
id: '3.3'
title: 多级缓存与异常防护
summary: 区分查不存在的场次、同一热点集中失效和大量键同时到期。对每一种情况设计独立实验。
---

## L1 + L2 多级缓存与三大异常防护

面对极高 QPS 的热点数据（如秒杀商品详情、全局配置），即使访问 Redis 也会打满网卡带宽。此时引入 **L1 本地内存缓存（如 Ristretto / BigCache）+ L2 Redis**：请求先查本机内存，未命中再查 Redis，最后回源 DB。同时必须防住三大经典异常：**缓存穿透**（查不存在的 ID → 缓存短时 Null 值或前置布隆过滤器）、**缓存击穿**（单个热点 Key 过期瞬间高并发打穿 DB → 使用 Go `singleflight` 合并并发回源请求）、**缓存雪崩**（大量 Key 同时过期 → 在基础 TTL 上增加随机抖动值）。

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

## 热 Key 与大 Key 治理

大 Key 要看值的字节数、操作复杂度和网络开销，避免一次性读取超大集合。热 Key 要看访问集中度。使用 LFU 策略时可用 redis-cli --hotkeys 辅助采样，结合业务埋点验证。singleflight 只合并同进程内的同键请求。

## 容易忽略的细节

- 使用 L1 本地缓存时，多实例间的数据一致性可通过 Redis Pub/Sub 广播失效消息来通知各节点主动剔除本地缓存，并设置较短的本地 TTL（如 30 秒）兜底。

## 官方参考

- [Redis · 内存淘汰](https://redis.io/docs/latest/develop/reference/eviction/)
- [Redis · 持久化](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/)
