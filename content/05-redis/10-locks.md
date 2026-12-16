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

锁值必须能区分每一次成功获取。假设甲的租期到期，乙已经在同一个键上取得新租约。甲恢复后若直接删除，就会把乙的锁删掉。即使甲先单独执行 GET 做判断，GET 与 DEL 之间仍可能发生过期和重新获取，因此要用脚本一次完成比较和删除。

## 幂等性三道防线与令牌桶限流

缓存幂等结果时把用户与请求键放在一起，并检查请求摘要。数据库用唯一约束防重，状态变更带条件。令牌桶按速率 r 补充，容量 b 限制突发量。每请求消耗一个令牌，无可用令牌时返回 HTTP 429。单实例可用 golang.org/x/time/rate，多实例需要考虑总额度的分配。

令牌桶有容量和补充速率两个参数。容量为 10、每秒补 2 个令牌，初始满桶可立即允许 10 次调用，随后空闲 3 秒便恢复 6 个。桶满后不再累积。限流决定一次尝试能否进入系统，幂等决定同一个业务意图能否产生多次效果，两者需要分别验证。

## 容易忽略的细节

- 比较持有者与删除必须原子执行，租约到期后旧持有者仍可能继续写入。需要严格防重时靠数据库条件、唯一约束或由存储验证的递增令牌。幂等键要绑定用户与请求内容。
