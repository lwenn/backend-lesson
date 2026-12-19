---
id: '3.2'
title: 四大核心缓存策略
summary: 系统对比 Cache-Aside、Read-Through、Write-Through 与 Write-Behind 四种缓存架构模式的读写流程与一致性权衡。
---

## 四大缓存策略读写流程与 Go 实现对比

引入 Redis 做缓存后，谁负责在未命中时查数据库、谁负责在更新时维护缓存？工程上有四种标准架构模式。下面先按读写路径把它们的职责边界拆清楚：

```text 四大缓存策略读写路径对照图
1. Cache-Aside (旁路缓存 - 业务代码直管 Redis 与 DB):
   读: App ─(1.查)─▶ Redis ─(2.Miss)─▶ App ─(3.查)─▶ DB ─(4.回写)─▶ Redis
   写: App ─(1.写)─▶ DB ──(2.删)──▶ Redis

2. Read-Through (读穿透 - 缓存代理组件统一接管回源):
   读: App ─(1.查)─▶ CacheProvider ─(2.Miss自动加载并回写)─▶ DB

3. Write-Through (写穿透 - 缓存代理同步双写):
   写: App ─(1.写)─▶ CacheProvider ─(2.写缓存+同步写DB，均成功才返回)─▶ DB

4. Write-Behind / Write-Back (异步回写 - 缓存先收写，后台合并刷库):
   写: App ─(1.写)─▶ CacheProvider ─▶ 立刻返回成功!  ... (后台定时批量合并刷盘) ──▶ DB
```

在 Go + Redis 实战中，四种策略对应的代码形态截然不同：

```go 四大缓存策略核心 Go 实现逻辑示意
// 1. Cache-Aside（旁路缓存）：Go 业务最常用，读回填 + 写先改 DB 再删缓存
func GetEventCacheAside(ctx context.Context, rdb *redis.Client, db *sql.DB, id int64) (*Event, error) {
	if raw, err := rdb.Get(ctx, key(id)).Bytes(); err == nil {
		return unmarshalEvent(raw) // 命中直接返回
	}
	ev, err := queryEventFromDB(ctx, db, id) // 未命中回源数据库
	if err != nil {
		return nil, err
	}
	_ = rdb.Set(ctx, key(id), marshalEvent(ev), 5*time.Minute).Err()
	return ev, nil
}

func UpdatePriceCacheAside(ctx context.Context, rdb *redis.Client, db *sql.DB, id, price int64) error {
	if _, err := db.ExecContext(ctx, "UPDATE events SET price = $1 WHERE id = $2", price, id); err != nil {
		return err
	}
	return rdb.Del(ctx, key(id)).Err() // 先提交 DB，再删缓存
}

// 2. Read-Through / Write-Through：业务只调用统一的 CacheProvider，由代理屏蔽 DB 细节
type Provider interface {
	Get(ctx context.Context, id int64) (*Event, error)   // Miss 时内部自动调 loader 回源并填充
	Put(ctx context.Context, ev *Event) error           // 先落库成功再同步刷新缓存（或原子协同）
}

// 3. Write-Behind：写操作只进本地缓冲/Redis 队列，后台 Ticker 聚合同一键的多次修改再批量落库
func (w *WriteBehindBuffer) IncrView(eventID int64) {
	w.mu.Lock()
	w.pending[eventID]++ // 多次 +1 在内存合并成一次增量
	w.mu.Unlock()
}
```

## 四种模式选型与适用场景对照表

| 策略名称 | 读写控制方 | 核心优点 | 致命缺点与避坑点 | 典型适用场景 |
| --- | --- | --- | --- | --- |
| **Cache-Aside**（旁路缓存） | 业务代码 | 架构清晰可控、只缓存热数据（懒加载）、无额外中间件 | 读写并发交错时有极小概率回填旧值，需短 TTL 兜底 | 场次详情、商品信息、用户资料等 90% 业务 |
| **Read-Through**（读穿透） | 缓存代理层 | 业务代码极简，数据源与上层调用方彻底解耦 | Redis 本身不内置 DB Loader，需自研代理或专用缓存组件 | 多服务共享的统一数据访问层（DAL） |
| **Write-Through**（写穿透） | 缓存代理层 | 写后缓存立即最新，通常与 Read-Through 成对使用 | 写链路变长、冷数据写入也会挤占缓存空间 | 读极多写极少、要求写后立即可见的配置项 |
| **Write-Behind**（异步回写） | 缓存代理层 | 写入延迟极低、可合并同一 Key 的高频修改，极大减轻 DB 压力 | **节点宕机可能丢失未刷盘增量**，数据一致性最弱 | 点赞数、演出浏览量、实时热度计数；**绝不能用于订单/库存** |

对 GoTicket 的核心交易数据（余票扣减与订单状态），必须在权威数据库事务里落盘提交；展示层的场次详情与列表则最适合使用 **Cache-Aside**（并可进一步叠加 [多级缓存防护](#read/3.3) 防止击穿）。

## 深度对比：先删缓存再改 DB vs 先改 DB 再删缓存

很多初学者写 Cache-Aside 更新逻辑时会在两种顺序之间犹豫。把两种顺序放到并发时间轴里对比，脏数据窗口的大小一目了然：

```text 两种删除顺序的并发脏数据窗口大小对比
[方案 A: 先删缓存，再更新 DB]  ──▶ 脏数据窗口 = 整个 DB 更新事务耗时 (数毫秒到数百毫秒，极大!)
  写者 W: DEL cache ──────────────(耗时 10ms 更新 DB 尚未提交)──────────────▶ COMMIT DB
  读者 R:     └── GET cache(Miss!) ──▶ SELECT DB(读到旧值!) ──▶ SET cache(旧值回填!)
  ▲ 只要 R 在 W 提交前的任意瞬间进场，就会把旧值稳稳写回缓存，且此后一直脏到过期!

[方案 B: 先更新 DB，再删缓存]  ──▶ 脏数据窗口 = 极窄的跨协程抢占倒挂 (极罕见)
  写者 W:                 UPDATE DB + COMMIT ──▶ DEL cache
  读者 R: GET(Miss) ─▶ SELECT DB(旧值) ──────────────────────▶ SET cache(旧值)
  ▲ 只有当 R 在 W 提交前完成 SELECT、且一直卡顿到 W 做完 DEL 之后才执行 SET 才会发生
  ▲ 因为 DB 写通常比纯内存/只读慢得多的概率极低，方案 B 的竞态概率比方案 A 低几个数量级!
```

正因如此，工程规范一律推荐**方案 B：先更新数据库并提交事务，再删除缓存**（而不是“先删缓存”，也不是“直接把新值覆写进缓存”）。

为什么也不推荐“先改 DB 再**更新**缓存”？假设写者 A 把 DB 改成 `1`，写者 B 把 DB 改成 `2`；若网络抖动让 B 先更新了缓存为 `2`，A 后更新缓存为 `1`，数据库最终状态是 `2`，缓存里却长期留着错误的 `1`！而**删除**是幂等且无序敏感的——不管谁先删，键都消失，下次读取自然从 DB 拉取最新真相。

## 容易忽略的细节与练习

- **删缓存失败怎么兜底**：如果数据库已经 `COMMIT`，紧接着 `rdb.Del(...)` 因为 Redis 网络超时失败了，缓存里就会留着老数据。稳健做法是结合短 TTL 兜底，以及把失败的删键任务写进本地 Outbox/MQ 重试，或由下一课介绍的 Binlog 异步监听组件补删。
- **对比练习**：假设要设计两个功能：功能甲是“全站演出实时浏览次数”（每秒上万次 `+1`，允许宕机丢失最后 2 秒统计）；功能乙是“演出票价修改”（写少读多，改价后希望尽快反映到详情页）。你分别会从四大策略中选哪一种？为什么？

## 参考解答

- 功能甲选 **Write-Behind**：先在 Redis/内存里高速累加计数（`INCR` 或内存聚合），后台每秒或每 5 秒批量把增量刷回 PostgreSQL，把每秒上万次 DB `UPDATE` 合并成一次批量写入。
- 功能乙选 **Cache-Aside（先更新 DB 票价，再删 Redis 缓存）**：票价属于核心商业数据，必须先确保数据库落盘，且修改频率低，删键懒加载既不会让冷场次占内存，也能避开并发写缓存的乱序覆盖问题。

## 官方参考

- [Redis · 缓存与客户端失效模式](https://redis.io/docs/latest/develop/use/client-side-caching/)
- [Redis · 键值过期与淘汰策略](https://redis.io/docs/latest/develop/reference/eviction/)
