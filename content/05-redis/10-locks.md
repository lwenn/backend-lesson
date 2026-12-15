---
id: '3.4'
title: 分布式锁、幂等与令牌桶
summary: 实战 Redis SET NX PX + Lua 原子解锁、接口幂等性三道防线，以及生产级令牌桶限流算法。
---

## 用 Lua 验证锁的持有者

用 SET NX 加过期时间获得一份临时租约。值用不可预测的唯一标识，释放时在同一个 Lua 脚本中比较归属并删除。TTL 必须大于零，释放操作应使用仍有效的有界 Context。

```go internal/lock/redis_lock.go
package lock

import (
	"context"
	"time"
	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

// Lua 脚本保证“校验锁归属 + 删除锁”的绝对原子性
var unlockScript = redis.NewScript(`
if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("DEL", KEYS[1])
else
    return 0
end
`)

func TryLock(ctx context.Context, rdb *redis.Client, key string, ttl time.Duration) (unlock func() error, ok bool, err error) {
	token := uuid.NewString()
	ok, err = rdb.SetNX(ctx, key, token, ttl).Result()
	if err != nil || !ok {
		return nil, false, err
	}
	return func() error {
		return unlockScript.Run(ctx, rdb, []string{key}, token).Err()
	}, true, nil
}
```

## 幂等性三道防线与令牌桶限流

缓存幂等结果时把用户与请求键放在一起，并检查请求摘要。数据库用唯一约束防重，状态变更带条件。令牌桶按速率 r 补充，容量 b 限制突发量。每请求消耗一个令牌，无可用令牌时返回 HTTP 429。单实例可用 golang.org/x/time/rate，多实例需要考虑总额度的分配。

## 容易忽略的细节

- 比较持有者与删除必须原子执行，租约到期后旧持有者仍可能继续写入。需要严格防重时靠数据库条件、唯一约束或由存储验证的递增令牌。幂等键要绑定用户与请求内容。
