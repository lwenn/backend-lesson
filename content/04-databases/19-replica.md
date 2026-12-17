---
id: replica
title: 读写分离与写后可见性
summary: 下单成功立刻查详情却返回 404，几秒后又出现。
---

## 物理流复制链路：为什么刚写完就查不到

为了分担主库读压力，工程上常把列表、详情查询引流到只读备库（Read Replica）。但 PostgreSQL 默认的异步物理流复制需要跨越“主库发日志 → 网络传输 → 备库写盘 → 备库重放”四道接力：

```text 主库 WAL 提交到备库重放可见全链路时间线
时间    主库 (Primary)                              只读备库 (Standby)
10ms    COMMIT 刷盘完成，返回客户端 "下单成功"
12ms    WAL Sender 进程读取新 WAL ──(TCP流)──▶ WAL Receiver 接收并写入 Standby WAL 文件
15ms                                                (此时数据只在 Standby 日志里，查询仍不可见!)
30ms    客户端立即跳转 GET /orders/42 ────────────▶ 路由到备库查询 ──▶ 返回 404! (Startup 尚未重放)
80ms                                                Startup 进程重放 WAL 到 Shared Buffers
                                                    ──▶ replay_lsn 追平 ──▶ 查询立即可见!
```

只要备库上的 Startup 重放进程还没把这笔事务对应的 WAL 应用到内存页，备库上的快照就还停留在过去——`30ms` 时数据库并没有丢数据，只是**主从复制存在重放延迟（Replication Lag）**。

## 主从延迟的 4 大常见成因

排查线上 `replay_lag` 飙升时，不能只猜“网络慢”，通常由以下四类根因之一引发：

1. **主库大事务或批量变更**：一条 `UPDATE` 或 `DELETE` 修改了 100 万行，主库在事务执行过程中就会产生几百 MB WAL，而备库必须等全部 WAL 逐条顺序重放完毕后才能一起提交可见，导致延迟呈现锯齿状突增。
2. **备库长查询阻塞重放（恢复冲突）**：在备库跑一个耗时 5 分钟的大报表 `SELECT`，如果主库同时做了 `VACUUM` 清理或表结构修改并生成了冲突的 WAL，备库 Startup 进程为了不破坏正在执行的报表快照，只能暂停重放等待（直到超过 `max_standby_streaming_delay` 参数阈值后取消该慢查询），直接把后续所有同步卡住。注意即便开启 `hot_standby_feedback = on` 避免备库查询被杀，代价也会转嫁成主库不能及时清理死元组而发生表膨胀。
3. **跨机房网络带宽打满或抖动**：大促高峰主库产生海量 WAL（例如每秒上百 MB），超出主备之间的网卡带宽或遇到 TCP 丢包重传，导致 `WAL Sender` 发送积压。
4. **备库磁盘 I/O 或单线程重放瓶颈**：备库通常配置比主库更省钱的机器或更慢的磁盘，或者后台 Checkpoint 占用大量 I/O 带宽，导致重放速度跟不上主库生成速度。

## 解决“读己之写”的 3 种工程方案对比

并不是所有查询都害怕几十毫秒延迟。首页热门演出列表允许短暂陈旧，继续放心走备库或缓存；而“下单后立刻跳到订单详情页”“修改个人资料后马上刷新展示”这类**读己之写（Read-Your-Own-Writes）**场景，需要在三种主流方案间权衡：

| 工程方案 | 核心实现机制 | 优点 | 代价与适用范围 |
| --- | --- | --- | --- |
| **1. 关键请求粘主库** | 业务上明确把“刚写完立刻要读的接口”（如支付结果轮询、订单确认页）固定路由到主库池 | 逻辑零入侵、绝对不会出现写后 404 | 主库承担这部分读压，适合写后必读比例不高的核心接口 |
| **2. 写后短期路由提示** | 用户任意写操作成功后，在 Cookie 或 Redis 写入 `primary_until = now + 5s`，窗口期内该用户全部读请求切到主库 | 覆盖全站所有页面，无需逐个接口判断，实现简单 | 写后 5 秒内该用户全部读流量落主库；若极端故障延迟超过 5 秒仍可能读旧 |
| **3. 带 LSN 水位等待** | 写请求带回主库 `pg_current_wal_lsn()`；读备库前对比 `pg_last_wal_replay_lsn() >= target_lsn`，短暂自旋等待（如 50ms），超时则降级走主库 | **按物理日志位置精确判断**，不浪费主库资源也不靠拍脑袋猜秒数 | 需在路由上下文透传 LSN 水位（如响应头/Session），架构实现最复杂 |

在实际的 Go 项目中，最稳妥的起步组合是**方案 1 + 方案 2**：对支付回调、订单结算页直接走主库连接池，普通用户信息修改后则通过短 Cookie/Redis 标记在 3~5 秒内将该用户流量粘滞到主库。下面演示方案 2 与方案 3 在 Go 路由层的基础实现形态：

```go internal/db/router.go
// 方案 2 示例：根据用户写入冷却窗口选择主库或只读备库连接池
func (r *DBRouter) PickReadPool(ctx context.Context, userID int64) *pgxpool.Pool {
	if r.wasRecentlyWritten(ctx, userID) {
		return r.primary // 写后 5 秒窗口内强制粘主库，保证 Read-Your-Own-Writes
	}
	return r.replica
}

// 方案 3 核心判断：查询备库是否已重放至目标 LSN，未追平则降级回主库
func (r *DBRouter) ReplicaCaughtUp(ctx context.Context, targetLSN string) bool {
	var caughtUp bool
	err := r.replica.QueryRow(ctx,
		`SELECT pg_last_wal_replay_lsn() >= $1::pg_lsn`, targetLSN,
	).Scan(&caughtUp)
	return err == nil && caughtUp
}
```

## 动手验证：观测复制滞后与重放位置

在配置了物理流复制的主库上执行下面 SQL，同时观测发送端字节差与重放时间延迟：

```sql 主库查看备库复制与重放滞后
SELECT application_name,
       state,
       sync_state,
       pg_wal_lsn_diff(pg_current_wal_lsn(), sent_lsn)   AS bytes_not_sent,
       pg_wal_lsn_diff(pg_current_wal_lsn(), write_lsn)  AS bytes_not_written,
       pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn) AS bytes_behind_replay,
       write_lag,
       replay_lag
FROM pg_stat_replication;
```

若在备库侧想确认自身重放进度（例如方案 3 做水位校验或排查是否卡在恢复冲突），可以执行 `SELECT pg_last_wal_receive_lsn(), pg_last_wal_replay_lsn(), now() - pg_last_xact_replay_timestamp() AS replay_delay;`。注意单机本地环境没有挂载备库时，`pg_stat_replication` 返回空集；生产告警应同时监控 `bytes_behind_replay` 与 `replay_lag`，切忌只看单一指标。

## 独立练习

1. 监控显示备库落后 `1 MB` WAL，是否可以直接等价于“落后 1 秒”？
2. 当用户下单成功跳转订单详情页时，若经过短时间等待后备库仍未追上，接口应该返回 `404 Not Found` 吗？
3. 为什么不建议把耗时十几分钟的离线 BI 统计大查询直接丢在给线上用户提供实时读服务的同一台只读备库上？

## 参考解答

1. 不能。`1 MB` 是字节偏移量，换算成时间完全取决于当前写入吞吐速率：大促每秒写 `20 MB` 时 `1 MB` 只落后 `50ms`，凌晨空闲每秒写 `10 KB` 时却可能对应几十秒前；必须结合 `replay_lag` 时间差判断。
2. 绝对不能把“备库暂未追平”伪装成“资源不存在的 404”。超出等待预算仍未追上时，应自动回源主库读取该笔订单；若主库也不可达，再返回 `503` 或提示“结果同步中请稍候”。
3. 因为 BI 长查询不仅会抢占备库 CPU 和磁盘 I/O 拖慢线上读响应，还极易触发恢复冲突（阻塞 Startup 进程重放 WAL），连带导致全站所有用户的只读查询同时看到严重滞后。离线大查询应隔离到专门的分析备库或数据仓库（如 ClickHouse）。

## 官方参考

- [PostgreSQL · 热备与流复制监控](https://www.postgresql.org/docs/current/warm-standby.html)
- [PostgreSQL · 复制状态视图 pg_stat_replication](https://www.postgresql.org/docs/current/monitoring-stats.html#MONITORING-PG-STAT-REPLICATION-VIEW)
- [PostgreSQL · 热备冲突与延迟参数](https://www.postgresql.org/docs/current/hot-standby.html)
