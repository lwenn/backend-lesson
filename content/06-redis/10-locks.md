---
id: '3.4'
title: 分布式锁、幂等与令牌桶
summary: 实战 Redis SET NX PX + Lua 原子解锁、接口幂等性三道防线，以及生产级令牌桶限流算法。
---

## 分布式锁：SET NX PX 与 Lua 原子解锁

在多个 API 实例之间协调互斥任务（例如定时抢占式发券或防止同一账号并发触发冷启动初始化），常会用 Redis 的 `SET key token NX PX 10000` 获取一把带自动过期时间（租约 TTL）的锁。

为什么不能只用 `DEL key` 释放锁？设想甲拿到锁并设定 `TTL = 10s`，但甲进程卡顿了 12 秒，锁已经自动过期并被乙重新拿到；此时甲苏醒如果直接执行 `DEL`，就会把**乙正在持有的锁误删**！即便甲在删除前先发一次 `GET` 校验是不是自己的 `token`，`GET` 返回相等后、发出 `DEL` 前的那微秒间隙里锁依然可能刚好过期。因此**“校验归属 + 删除锁”必须放进同一个 Lua 脚本原子执行**：

```go internal/lock/redis_lock.go
package lock

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

// Lua 脚本保证“校验锁归属 token + 删除锁”绝对原子性
var unlockScript = redis.NewScript(`
if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("DEL", KEYS[1])
else
    return 0
end
`)

func TryLock(ctx context.Context, rdb *redis.Client, key string, ttl time.Duration) (unlock func() error, ok bool, err error) {
	token := uuid.NewString() // 每次加锁生成唯一不可预测的持有者标识
	ok, err = rdb.SetNX(ctx, key, token, ttl).Result()
	if err != nil || !ok {
		return nil, false, err
	}
	return func() error {
		// 使用仍有合理超时的独立 Context，避免外层请求刚好取消导致锁无法及时释放
		releaseCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		return unlockScript.Run(releaseCtx, rdb, []string{key}, token).Err()
	}, true, nil
}
```

记住一条底线：分布式锁只是为了减少并发冲突（效率优化），**如果租期到期时任务其实还在跑，旧进程仍可能继续写库**，下一课的 Fencing Token 将彻底堵住这个漏洞。

## 令牌桶限流原理与 Go / Redis 实现

限流控制请求准入，幂等保证同一次意图只生效一次，两者缺一不可。为了应对突发流量同时压平平均速率，工程上最常用**令牌桶（Token Bucket）**：

```text 令牌桶限流算法示意 (容量 b=10, 补充速率 r=2 tokens/s)
       以恒定速率 r = 2/s 滴入令牌
                 │
                 ▼
         ┌───────────────┐
         │ ● ● ● ● ●     │  桶最大容量 b = 10（超出溢出丢弃）
         │ ● ● ● ● ●     │  初始满桶可应对最多 10 次突发请求
         └───────┬───────┘
                 │
   请求到达 ──▶ 尝试取走 1 个令牌
                 ├── 取到 ──▶ 放行进入业务逻辑
                 └── 桶空 ──▶ 拒绝请求，返回 HTTP 429 Too Many Requests
```

单实例限流可直接使用 Go 标准扩展库 `golang.org/x/time/rate`（基于时间差惰性计算令牌数，无需后台定时协程）；跨多实例全局限流（例如按用户 ID 或 API Key 限制全集群总速率）则交由 Redis Lua 脚本原子计算与扣减：

```go internal/ratelimit/limiter.go
package ratelimit

import (
	"context"
	"time"

	"github.com/redis/go-redis/v9"
	"golang.org/x/time/rate"
)

// 1. 单实例内存令牌桶：每 500ms 产生 1 个令牌 (2 req/s)，允许突发 10 个
func NewLocalLimiter() *rate.Limiter {
	return rate.NewLimiter(rate.Limit(2), 10)
}

// 2. 分布式 Redis 令牌桶：惰性按时间差补桶并原子扣减 1 个令牌（返回 1 放行，0 限流）
var tokenBucketScript = redis.NewScript(`
local key = KEYS[1]
local rate = tonumber(ARGV[1])      -- 每秒补充速率
local capacity = tonumber(ARGV[2])  -- 桶容量
local now = tonumber(ARGV[3])       -- 当前时间戳(秒，含小数)

local data = redis.call("HMGET", key, "tokens", "last_ts")
local tokens = tonumber(data[1])
local last_ts = tonumber(data[2])
if tokens == nil then
    tokens = capacity
    last_ts = now
else
    local delta = math.max(0, now - last_ts)
    tokens = math.min(capacity, tokens + delta * rate)
    last_ts = now
end

if tokens < 1 then
    redis.call("HMSET", key, "tokens", tokens, "last_ts", last_ts)
    redis.call("EXPIRE", key, math.ceil(capacity / rate) * 2)
    return 0
end

tokens = tokens - 1
redis.call("HMSET", key, "tokens", tokens, "last_ts", last_ts)
redis.call("EXPIRE", key, math.ceil(capacity / rate) * 2)
return 1
`)

func AllowDistributed(ctx context.Context, rdb *redis.Client, key string, rps, burst int) (bool, error) {
	now := float64(time.Now().UnixNano()) / 1e9
	allowed, err := tokenBucketScript.Run(ctx, rdb, []string{key}, rps, burst, now).Int()
	if err != nil {
		return false, err
	}
	return allowed == 1, nil
}
```

## 幂等性三道防线与容易忽略的细节

- **接口幂等三道防线**：1）前置 Redis 缓存幂等结果（`user_id + Idempotency-Key` 绑定请求参数摘要，防并发连点并识别同键不同参篡改）；2）数据库 `UNIQUE (user_id, idempotency_key)` 唯一约束兜底防重；3）状态机条件更新 `WHERE status = 'PENDING'` 保证状态流转只生效一次。
- **区分限流与幂等**：限流决定“单位时间放多少次尝试进门”，幂等决定“同一个下单意图重试多次是否只产生一笔订单”。两者不能互相替代，必须分别校验。

## 官方参考

- [Redis · 分布式锁模式与注意事项](https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/)
- [Go pkg · time/rate 令牌桶限流器](https://pkg.go.dev/golang.org/x/time/rate)
- [Redis · EVAL 与 Lua 原子脚本](https://redis.io/docs/latest/commands/eval/)
