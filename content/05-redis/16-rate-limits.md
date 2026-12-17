---
id: '3.5'
title: 验证缓存、限流与幂等下单
isMilestone: true
milestoneBadge: 实战 M3
summary: 给场次查询加缓存，给下单路径加限流与幂等约束，再单独实验 Lua 预扣。
---

## 准备与目标

1. **场次详情缓存**：为 `GET /api/v1/events/:id` 接入 Cache-Aside 缓存 + 随机 TTL 防雪崩 + 空值缓存防穿透 + `singleflight` 防击穿。
2. **分层限流**：基于 Redis 实现 IP/用户级令牌桶限流中间件，超限返回 `429 Too Many Requests`。
3. **幂等下单中间件**：校验请求头 `Idempotency-Key`，并发重复提交只执行一次业务。
4. **可选预扣实验**：单独验证 Lua 预筛选。预扣后还要提交数据库，超时或失败要走去重补偿与对账。主线允许直接使用数据库条件扣减。

先单独验证缓存命中和限流，再执行购票。将每次请求分到已命中、回源、限流拒绝、重复请求和真实新订单几类。若只看接口吞吐，缓存返回的请求和真实写入混在一起，无法证明数据库的扣减逻辑经受了并发测试。

## 核心代码：Redis Lua 原子预扣库存

以下脚本只演示 Redis 内的一人一票规则。先为 `event:stock:{1}` 设置库存，测试时对同一场次使用相同哈希标签 `{eventID}` 以便在 Redis Cluster 上落到同一槽。切记脚本不能替代数据库事务：

```go internal/cache/seckill_lua.go
package cache

import (
	"context"

	"github.com/redis/go-redis/v9"
)

// 返回值：1=预扣成功，0=库存不足，-1=该用户已抢过
var preDeductScript = redis.NewScript(`
local stockKey = KEYS[1]
local boughtSetKey = KEYS[2]
local userID = ARGV[1]

if redis.call("SISMEMBER", boughtSetKey, userID) == 1 then
    return -1
end

local stock = tonumber(redis.call("GET", stockKey) or "0")
if stock <= 0 then
    return 0
end

redis.call("DECR", stockKey)
redis.call("SADD", boughtSetKey, userID)
return 1
`)

func PreDeductTicket(ctx context.Context, rdb *redis.Client, eventID, userID string) (int64, error) {
	return preDeductScript.Run(ctx, rdb,
		[]string{"event:stock:{" + eventID + "}", "event:bought:{" + eventID + "}"},
		userID,
	).Int64()
}
```

在全新测试场次上放 1 张票。甲首次请求返回 `1`，甲再次请求返回 `-1`，乙请求返回 `0`。脚本先查购买集合，所以甲重放时即使没有余票也能识别为重复。若后续数据库提交失败，必须先依据 `Idempotency-Key` 确认数据库最终提交结果，只有确认未成交时才允许按预扣编号补回一次库存和移除已购标记，绝不能在每次超时时无脑加回库存。

## 实验：区分重复查询和随机穿透

1. 固定 100 个无效 ID，各查 10 次。记录开启空值缓存前后的数据库查询次数、P99 与命中率。
2. 换成 1,000 个完全不同的无效 ID。观察空值缓存效果为何有限，并比较参数格式校验、限流和布隆过滤器。
3. 暂停 Redis，确认应用降级回源受并发信号量上限保护，重复下单与库存扣减仍严格受 PostgreSQL 事务约束。

## 验收清单

- [ ] 同一用户与同一请求键并发 5 次只扣 1 张票，相同键不同内容被拒绝。 <!-- id:c3_5_1 -->
- [ ] 触发限流时返回 HTTP 429，恢复流量后可正常下单。 <!-- id:c3_5_2 -->
- [ ] 两种无效 ID 分布都有查询次数与延迟对照。 <!-- id:c3_5_3 -->
- [ ] 缓存不可用时库存仍守恒，能解释预扣失败的补偿方式。 <!-- id:c3_5_4 -->

## 官方参考

- [Redis · EVAL 与 Lua 原子脚本](https://redis.io/docs/latest/commands/eval/)
- [Go pkg · singleflight 并发合并](https://pkg.go.dev/golang.org/x/sync/singleflight)
- [Go pkg · time/rate 令牌桶限流器](https://pkg.go.dev/golang.org/x/time/rate)
- [Redis · 客户端缓存与失效模式](https://redis.io/docs/latest/develop/use/client-side-caching/)
