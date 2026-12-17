---
id: pipeline
title: Pipeline 与事务隔离
summary: 批量读取 40 个场次，往返延迟 2ms，怎样减少等待？
---

## 为什么逐条查询浪费网络 RTT

在应用与 Redis 之间，一次来回网络通信（RTT）通常在 `0.5ms ~ 2ms` 之间，而 Redis 执行一条 `GET` 只需 `0.02ms`。如果循环调用 40 次 `GET`，即便服务器瞬间算出结果，光是一问一答等待网络来回也要消耗 `40 × 2ms = 80ms`！

**Pipeline（管道）** 把 40 条指令打包进同一批网络写缓冲一口气发过去，服务端依次执行后再把 40 个回复打包发回，把网络往返从 `N` 次压缩到接近 `1` 次：

```text 逐条串行请求 vs Pipeline 批量管道 RTT 对比
1. 普通串行 (40 次 RTT ≈ 80ms):
   Client ──GET k1──▶ Redis ──v1──▶ Client ──GET k2──▶ Redis ──v2──▶ ... (等待 40 轮)

2. Pipeline 管道 (1 次 RTT ≈ 2ms):
   Client ──[GET k1, GET k2, ..., GET k40]──▶ Redis 依次执行并缓冲输出
   Client ◀──[v1,     v2,     ..., v40    ]───┘
```

注意：**Pipeline 只是网络批处理优化，不具备原子性！** 在服务端依次执行这 40 条命令的间隙，其他客户端的命令依然可以插队穿插执行。如果要把多条命令作为一个不被插队的整体执行，需要用到 Redis 事务 `MULTI / EXEC`（或 Lua 脚本）。

## Pipeline vs MULTI/EXEC 实战演练

先在 Go 中使用 `go-redis` 的 `Pipelined` 批量读取多个场次（同时也可以先将大批命令通过文本喂给 `redis-cli --pipe` 批导入）。记住：**必须限制每批条数与总字节数**（例如每批不超过 200 条或数百 KB），否则海量命令和回复会把客户端与 Redis 的输出缓冲内存撑爆：

```go internal/cache/batch_get.go
package cache

import (
	"context"
	"github.com/redis/go-redis/v9"
)

func BatchGetEvents(ctx context.Context, rdb *redis.Client, keys []string) (map[string]string, error) {
	pipe := rdb.Pipeline()
	cmds := make(map[string]*redis.StringCmd, len(keys))
	for _, k := range keys {
		cmds[k] = pipe.Get(ctx, k)
	}
	// 一次网络往返发出全部命令；注意 err 可能是部分命令返回 redis.Nil
	_, _ = pipe.Exec(ctx)

	res := make(map[string]string, len(keys))
	for k, cmd := range cmds {
		val, err := cmd.Result()
		if err == redis.Nil {
			continue // 单个键未命中不算网络故障
		}
		if err != nil {
			return nil, err // 遇到真实错误再中止或记录
		}
		res[k] = val
	}
	return res, nil
}
```

下面再用 `redis-cli` 对比 `MULTI / EXEC` 事务的“不回滚”特性——Redis 事务只保证排队期间不被其他客户端打断，**遇到运行时类型错误并不会像关系型数据库那样回滚前面已成功的命令**：

```sh 验证 MULTI/EXEC 遇到运行时错误不会回滚
redis-cli <<'END'
MULTI
SET demo:qty ticket EX 120
INCR demo:qty
GET demo:qty
EXEC
END
```

执行后观察三行输出：`SET` 返回 `OK`，`INCR` 返回 `ERR value is not an integer or out of range`，而第三句 `GET` 依然能读到 `"ticket"`！若业务代码只检查 `EXEC` 整体有没有返回切片而不逐一核对每条子回复的错误，就会把部分失败当作全部成功。

| 特性对比 | Pipeline（管道） | `MULTI / EXEC`（事务） | Lua 脚本 |
| --- | --- | --- | --- |
| 减少网络 RTT | 是（核心目的） | 配合 Pipeline 才减少 | 是（单次发送调用） |
| 隔离其他客户端插队 | **否**（可穿插） | 是（EXEC 时连续执行） | 是（全程原子独占） |
| 前后步条件分支判断 | 否 | 否（只能入队固定命令） | **是**（支持 `if/else`） |
| 运行时错误是否回滚 | 否 | **否** | **否** |

## 独立练习

1. 上面 `MULTI/EXEC` 示例中，如果把 `SET demo:qty ticket` 改成 `SET demo:qty 7`，三条命令分别返回什么？
2. 在分布式系统里把 10,000 个查询合成一个超大 Pipeline 一次发出，会有哪些风险？如果使用的是 Redis Cluster 集群，Pipeline 里包含不同槽位的键又会怎样？

## 参考解答

1. 分别返回 `OK`、`8`（整数递增成功）和 `"8"`。
2. 超大 Pipeline 会让服务器在执行完之前将海量回复全部暂存在输出缓冲区（可能触发 `client-output-buffer-limit` 断连），同时把这段时间主线程独占住拖垮其他请求的 P99 延迟。工程上要同时限制单批条数与预估总大小；在 Redis Cluster 模式下，客户端驱动（如 `go-redis` ClusterClient）必须先按槽位把键分组发往不同节点，无法靠单条网络连接直发。

## 官方参考

- [Redis · Pipeline 批量管道](https://redis.io/docs/latest/develop/using-commands/pipelining/)
- [Redis · 事务与 MULTI/EXEC 语义](https://redis.io/docs/latest/develop/interact/transactions/)
