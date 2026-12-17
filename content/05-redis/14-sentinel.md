---
id: sentinel
title: Sentinel 与主从切换
summary: 主节点故障后，客户端如何找到新主，已经确认的写会怎样？
---

## Sentinel 探活、Gossip 发现与故障转移全流程

单台 Redis 节点一旦硬件宕机或宿主机断电，依赖它的读缓存和限流服务就会集体停摆。**Redis Sentinel（哨兵）** 是一套独立的高可用仲裁集群（生产至少部署 **3 个奇数个 Sentinel 进程**，且必须与 Master/Replica 物理隔离，不能和 Master 放在同一台宿主机上）。

Sentinel 通过三条后台任务自动发现拓扑并监控健康：每 **10 秒**向 Master/Replica 发 `INFO` 拉取最新副本列表、每 **2 秒**往 `__sentinel__:hello` 频道发 Gossip 广播互相交换地址与主观状态、每 **1 秒**向所有节点发 `PING` 探活。发生故障时严格按四步走完 Failover：

```text Redis Sentinel 架构与 SDOWN -> ODOWN -> Failover 状态流转
             [Sentinel 1] ══(Gossip __sentinel__:hello)══ [Sentinel 2] ══ [Sentinel 3]
                  │                              │                              │
                  └───────────────────────(每秒 PING)───────────────────────────┘
                                                 │
                                                 ▼
               [Master 主库 (写)] ══(异步复制)══▶ [Replica 1] + [Replica 2]

故障转移四步流转 (假设总计 3 个 Sentinel，配置 quorum = 2):
  1. SDOWN (主观下线): Sentinel 1 超过 down-after-milliseconds 未收到 Master 回复，自己标记主观下线
  2. ODOWN (客观下线): 询问同伴，凑齐 >= quorum(2) 个 Sentinel 确认不可达 ──▶ 标记 Master 客观下线!
  3. Leader 选举:      Sentinel 间发起 Raft 投票，必须获得【所有 Sentinel 过半数 (3/2+1=2)】授权选出唯一执行者
  4. 选新主并通知:     Leader 挑出优先级高、复制偏移量最新的 Replica 发 SLAVEOF NO ONE 提升为新 Master，
                       让另一台 Replica 改追新主，并通过 +switch-master Pub/Sub 通知客户端重建连接池
```

## 区分 `quorum` 与 `majority` 两个门槛

这是面试与生产配置里最容易混淆的两个门槛：

- **`quorum`（法定人数）** 只用于判定“主库是不是真的挂了（从 SDOWN 晋升到 ODOWN）”；注意 ODOWN 判定只针对 Master，不针对 Replica。
- **真正动手执行切换的 Leader 选举，必须获得配置文件中所有已知 Sentinel 总数的“绝对多数（`N/2 + 1`）”授权**！即使把 3 台 Sentinel 的 `quorum` 配成 `1`，一旦另外 2 台 Sentinel 同时失联只剩 1 台，这 1 台虽然能独自标记 `ODOWN`，却凑不够 2 票多数选不出 Leader，故障转移依然会卡死。

## 异步复制丢数据与 `min-replicas-to-write` 防脑裂

由于 Redis 主从默认是**异步复制**，Master 向客户端返回 `OK` 时并不等待 Replica 收到。如果在网络分区期间，旧 Master 被孤立在分区 A（客户端 A 还能连上它并继续写入），而 Sentinel 在分区 B 已经把 Replica 1 提升成了新 Master——等网络恢复后旧 Master 被降级追随新主，它在分区期间确认的所有写操作会被**全部截断丢失**，这就是异步复制脑裂丢数据。

可以在 `redis.conf` 里加两道护栏收窄这个窗口：

```text 防止旧主在被孤立期间继续盲目接收写入
min-replicas-to-write 1      # 至少要有 1 个副本健康在线，Master 才允许接收写请求
min-replicas-max-lag  10     # 且该副本最近一次心跳 ACK 延迟不能超过 10 秒
```

一旦旧 Master 失去与大多数副本的联系，最晚在 `10 秒` 内就会自动拒绝写请求（返回错误），把脑裂丢数据的最大窗口死死锁在 10 秒内。代价也很明确：当所有副本都宕机时，即便主库本身活着也会拒绝写入（用可用性换取数据安全）。

## 客户端连接池的重连与 `go-redis` 配置实践

主从切换完成后，为什么有的老应用明明连着 Sentinel，切换后却持续报 `READONLY You can't write against a read only replica`？原因在于切换前连接池里已经建好了一批直连“旧主库”的长 TCP 连接；等旧主恢复并被 Sentinel 降级成只读从库后，沿用旧连接的写请求自然会被拒。

以 Go 官方推荐的 `github.com/redis/go-redis/v9` 为例，使用 `redis.NewFailoverClient` 时，客户端连接池会自动做三件事：

1. 启动时轮询 `SentinelAddrs`，执行 `SENTINEL get-master-addr-by-name mymaster` 拿到当前主库真实 IP:Port；
2. 后台订阅 Sentinel 的 `+switch-master` Pub/Sub 频道，一旦收到切换通知立刻更新内部目标地址、**关闭旧连接并重新向新主库建池**；
3. 万一 Pub/Sub 通知有几百毫秒延迟，应用连向旧主遇到 `READONLY` 报错时，客户端内部错误处理器也会主动销毁池中失效连接并重新查询 Sentinel 重试。

```go internal/cache/sentinel_client.go
rdb := redis.NewFailoverClient(&redis.FailoverOptions{
	MasterName:       "mymaster",
	SentinelAddrs:    []string{"10.0.1.11:26379", "10.0.1.12:26379", "10.0.1.13:26379"},
	Password:         os.Getenv("REDIS_PASSWORD"),
	SentinelPassword: os.Getenv("SENTINEL_PASSWORD"),
	DialTimeout:      2 * time.Second,
	ReadTimeout:      500 * time.Millisecond,
	WriteTimeout:     500 * time.Millisecond,
})
```

## 动手验证：检查 Sentinel 主库地址与法定人数健康

在配置了主从与 Sentinel（默认监听 `26379` 端口）的实验环境中运行下面两条巡检命令（入门版单机 Compose 只启动了独立 Redis，不含 `26379` 监控节点）：

```sh 查询 Sentinel 当前主节点与仲裁法定人数健康状态
redis-cli -p 26379 SENTINEL get-master-addr-by-name mymaster
redis-cli -p 26379 SENTINEL ckquorum mymaster
```

日常变更发布或机房割接前，务必先跑一遍 `SENTINEL ckquorum mymaster`：只有确认同时满足 `quorum` 门槛和大多数选举条件，这套高可用集群才真正具备自动故障转移能力。

## 独立练习

1. 一套集群共有 3 个 Sentinel 节点，配置为 `sentinel monitor mymaster 127.0.0.1 6379 1`（`quorum = 1`）。某次机房故障导致 2 个 Sentinel 失联，只剩 1 个 Sentinel 存活且主库同时宕机。这仅存的 1 个 Sentinel 能把副本提升成新主库吗？
2. 某业务把 `min-replicas-to-write` 设成 `1` 来防脑裂，结果两台从库同时重启升级时，主库的所有写请求全部报错失败，这是正常现象还是故障？

## 参考解答

1. 不能！虽然 `quorum = 1` 允许它标记出 `ODOWN`，但下一步 Raft Leader 选举需要获得 Sentinel 总数 3 的过半数授权（至少 **2 票**）。1 票达不到过半数，Failover 会一直等待直到另一个 Sentinel 恢复连线。即便将来集群恢复并完成切换，异步复制仍存在丢失未同步写命令的风险，因此不能只把 Redis 当作唯一可靠持久化真相源。
2. 这是符合配置的预期行为。两台从库同时下线后，满足延迟要求的在线副本数为 `0`，触发了 `min-replicas-to-write 1` 的写保护拒绝写入。因此对从库做维护或重启升级时，**必须逐台滚动操作**，时刻保持至少 1 台健康副本在线。

## 官方参考

- [Redis · Sentinel 高可用与故障转移原理](https://redis.io/docs/latest/operate/oss_and_stack/management/sentinel/)
- [Go pkg · go-redis FailoverClient 哨兵客户端](https://pkg.go.dev/github.com/redis/go-redis/v9#NewFailoverClient)
