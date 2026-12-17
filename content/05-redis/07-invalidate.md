---
id: invalidate
title: 缓存失效与旧值回填
summary: 数据库已提交，缓存也删了，为什么还能读到旧票价？
---

## 一步步推演：慢读回填旧值的严苛时序条件

上一课我们得出结论：Cache-Aside 中“先更新 DB，再删除缓存”远比“先删缓存”安全。但为什么依然有人在极端压测下看到“数据库明明已经提交新票价，缓存也确实被删过，接口却又吐出了旧票价”？

把读者 `R` 和写者 `W` 的每一步拆到微秒级时间轴上，就能看清这个现象成立需要**同时满足五个严苛条件**：

```text 读者 R 与写者 W 交错导致旧值回填 5 步时序图
时刻   读者 R (缓存未命中回源)                数据库 (DB)              缓存 (Redis)         写者 W (修改票价)
t1     GET event:7 ──▶ (Miss)
t2     SELECT price ────────────────────────▶ 读到旧值 7700
       [条件1~3: R 恰好遇到 Miss、且 SELECT 抢在 W 提交之前读完旧快照!]
       (紧接着 R 发生 GC STW 停顿 / 协程调度挂起 / 网络抖动...)
t3                                            更新为 8800 并 COMMIT ◀────────────────────── UPDATE ... SET price=8800
t4                                                                     DEL event:7 ◀─────── 删除缓存成功!
t5     [条件4~5: R 终于苏醒，SET 落在了 t4 DEL 之后!]
       SET event:7 = 7700 ───────────────────────────────────────────▶ 写入旧值 7700! (脏数据覆盖完成!)
```

为什么实际生产中它极罕见、却又真实存在？因为正常情况下，一次单行 `SELECT`（`< 1ms`）加上一次内存 `SET`（`< 0.5ms`），通常比一次要走事务提交和磁盘 WAL `fsync` 的 `UPDATE`（`2~10ms`）快得多，很难晚于 `t4`；但只要 `t2` 到 `t5` 之间刚好撞上 Go GC 停顿、容器 CPU 抢占或跨机房网络抖动，**Redis 的 `DEL` 无法阻止在它之后到达的 `SET`**，旧值 `7700` 就会被成功写回。

## 三种工程解法深度对比

为了堵住 `t5` 的旧值回填，工程界先后演化出三类应对方案，它们的复杂度和可靠性差异巨大：

| 工程方案 | 核心实现思路 | 真实局限与工程评价 |
| --- | --- | --- |
| **1. 短 TTL 兜底 + 业务交易查库** | 把展示缓存 TTL 压到可控窗口（如 `30~60s`），配合 `singleflight` 减少并发 Miss；真正下单扣款一律走 DB 事务 | 性价比最高！95% 的互联网展示业务只需容忍极小概率的数十秒陈旧，不必过度设计 |
| **2. 延迟双删** | 写者先 `DEL` 缓存 → 更新 DB → `time.Sleep(500ms)`（或发延迟消息）→ 再 `DEL` 一次 | **在极端慢查询下依然失效！** 如果读者 `R` 卡顿了 `1.2s` 才执行 `t5`，`500ms` 后的第二次删除依然早于 `t5`；且同步 `Sleep` 直接拉长写接口 RT |
| **3. 版本水位 Lua 校验 / CDC Binlog** | 方式 A：写者更新后在缓存保留带单调版本号的墓碑/水位；读者回填用 Lua 对比版本。<br>方式 B：读路径**只读不写**，由 Canal/Debezium 订阅数据库事务日志顺序更新缓存 | **唯一能从根上消除 `t5` 竞态的方案**；代价是引入 Lua 水位维护或 CDC 同步中间件，运维复杂度最高 |

注意**方式 3A 的常见误区**：如果写者 `W` 在 `t4` 把缓存键整个 `DEL` 删掉了，读者 `R` 在 `t5` 执行 Lua 时键根本不存在，就无法知道当前最新版本号已经到了 `v8`！因此若要用 Lua 拦截旧回填，写者不能直接一删了之，而必须维护一个**TTL 足够长的独立版本水位键**（或写入带最新版本号的墓碑/新值），回填时只在版本不低于水位时才允许写入：

```lua Lua 脚本：仅当回填版本不低于已记录水位时才写入缓存
-- KEYS[1]: 数据缓存键 (如 event:7)
-- KEYS[2]: 版本水位键 (如 event:7:ver，由写者原子写入最新 version，且 TTL >= 数据键)
-- ARGV[1]: 本次查 DB 读到的版本号 (如 "7")
-- ARGV[2]: 序列化后的业务 JSON
-- ARGV[3]: 缓存 TTL 秒数 (如 "60")
local latestVer = redis.call("GET", KEYS[2])
if latestVer and tonumber(ARGV[1]) < tonumber(latestVer) then
    return 0 -- 已有更新的写入发生过，拒绝用旧值污染缓存!
end
redis.call("SET", KEYS[1], ARGV[2], "EX", tonumber(ARGV[3]))
return 1
```

另一种彻底避免业务读写并发打架的思路是 **CDC（Change Data Capture）异步失效**：业务接口完全只管写数据库，不碰 Redis；由 Canal（MySQL）或 Debezium（PostgreSQL 逻辑复制槽）单线程按 WAL/Binlog 顺序消费已提交的变更流，统一往 Redis 删除或覆盖最新值：

```text CDC (Binlog / WAL) 订阅异步更新缓存链路
业务写请求 ──▶ PostgreSQL (提交事务并写入 WAL)
                    │
                    ▼ (逻辑复制槽按提交顺序流出)
               Debezium / 同步服务 ──▶ 按版本顺序执行 Redis DEL / SET ──▶ 彻底解耦业务写与缓存维护!
```

需要注意的是，CDC 链路本身也有几百毫秒的异步传输延迟，若同时允许业务读路径回填，依然要配合上面的版本水位校验或把读回源也收口，避免冷启动 Miss 时撞上正在路上的变更消息。

## 动手验证：用 Go `chan` 100% 稳定复现旧值回填

平时极难碰到的时序竞态，用两个无缓冲 `chan` 在单测里就能毫秒级稳定复现：

```go internal/cache/stale_repro_test.go
chReadDone := make(chan struct{})
chWriteDone := make(chan struct{})

// 协程 R：模拟慢读回源
go func() {
	oldPrice := readDBPrice(ctx, db, 7) // t2: 读到旧值 7700
	close(chReadDone)                   // 通知写者可以开始更新
	<-chWriteDone                       // 人为制造卡顿，等到写者删完缓存后才苏醒
	_ = rdb.Set(ctx, "event:7", oldPrice, time.Minute).Err() // t5: 把 7700 写回 Redis!
}()

// 协程 W：等待 R 读完旧值后更新 DB 并删缓存
<-chReadDone
updateDBPrice(ctx, db, 7, 8800)     // t3: 数据库已是 8800
_ = rdb.Del(ctx, "event:7").Err()   // t4: 缓存已删
close(chWriteDone)
```

## 独立练习

1. 如果只在缓存 JSON 值里附带一个 `version` 字段，写者在 `t4` 直接执行 `DEL event:7`，读者 `t5` 用 Lua 判断“若缓存存在且里面的版本更高则放弃写入，若不存在则直接写”。这套逻辑能拦住 `t1~t5` 的旧值回填吗？
2. 为什么“先更新 DB，再删缓存”搭配延迟双删，遇到一次 2 秒的数据库慢连接池或 Full GC 时仍然可能留下脏数据？

## 参考解答

1. 不能！因为写者在 `t4` 已经执行 `DEL event:7` 把键删空了，到了 `t5` 读者 Lua 去查 Redis 时看到的是 `nil`（键不存在），根本无从得知数据库其实已经提交了 `v8`，于是照样把 `v7` 写进了缓存。要让 Lua 生效，写者必须留下不可抹除的更高版本水位（如独立水位键或写新版本墓碑值），而不能一删了之。
2. 因为延迟双删的睡眠时间（如 `500ms`）是拍脑袋拍出来的经验值。一旦读者 `R` 在 `t2` 拿到旧值后停顿了 `2000ms`，写者哪怕在 `500ms` 后做了第二次 `DEL`，依然发生在这 `2000ms` 的停顿结束之前——等读者醒来执行 `t5` 的 `SET` 时，前面两次 `DEL` 都早已成为过去式。

## 官方参考

- [Redis · 客户端缓存与失效模式](https://redis.io/docs/latest/develop/use/client-side-caching/)
- [Redis · Lua 脚本原子校验](https://redis.io/docs/latest/develop/interact/programmability/eval-intro/)
