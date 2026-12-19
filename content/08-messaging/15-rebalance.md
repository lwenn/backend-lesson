---
id: rebalance
title: Kafka 再均衡与位点提交
summary: 剖析触发 Rebalance 的两大高频元凶，对比 Eager 与 Cooperative Sticky 策略，推演并发下的最小连续前缀提交。
extra: true
---

## 触发再均衡的两大高频元凶与参数联动

当消费组内的成员拓扑或订阅关系变化时，服务端协调器（Group Coordinator）会触发**再均衡（Rebalance）**，重新分配各分区的归属权。除了正常的滚动发版扩缩容与 Topic 新增分区外，线上绝大多数异常抖动来自以下两个超时参数：

| 关键参数 | 默认典型值 | 判定机制与故障元凶现场 | 排障与调优方向 |
| --- | --- | --- | --- |
| **`session.timeout.ms`** + `heartbeat.interval.ms` | `45s` / `3s`（旧版 `10s`/`3s`） | **心跳超时**：后台独立心跳线程定期向 Coordinator 保活。若进程挂掉、断网或机器发生长时 Full GC，超过 `session.timeout.ms` 未收到心跳即踢出组 | `heartbeat.interval.ms` 设为超时时间的 `1/3`；避免过小导致网络抖动频繁误踢 |
| **`max.poll.interval.ms`** + `max.poll.records` | `5m` / `500` 条 | **单批处理超时（高频元凶！）**：哪怕心跳线程还活着，只要两次调用 `Poll()` 的间隔超过此阈值，Coordinator 就认定业务线程卡死，强行踢出组 | **最危险的是引发活锁循环**：500 条慢消息耗时 6 分钟 → 刚处理到第 400 条就被踢 → 分给 B 实例拉同一批 500 条继续超时被踢！解法：调小 `max.poll.records`（如 50）或调大间隔 |

## Eager 全量停顿 vs Cooperative Sticky 平滑迁移

早期策略和现代增量策略在重新分配分区时的影响天差地别：

```text Eager（全量停顿）vs Cooperative Sticky（协作粘性）两阶段迁移
1) Eager Rebalance（Stop-The-World 全组几十秒停摆）：
   扩容实例 C3 加入 ──▶ [所有实例 C1, C2 立刻撤销手里全部分区 P0~P3] ──▶ 全组彻底停消费等待同步！
                    ──▶ 协调器收集全员状态，统一重新派发 [C1:P0,P1 | C2:P2 | C3:P3] ──▶ 恢复消费

2) Cooperative Sticky（协作粘性两阶段平滑迁移，生产首选）：
   第一阶段：协调器算出仅需让出 P3。C1/C2 只撤销 P3，【P0, P1, P2 全程不停顿、持续正常消费！】
   第二阶段：下一轮轻量同步把无人认领的 P3 单独派给新加入的 C3，其余分区尽量粘在原实例上。
```

**Cooperative Sticky Rebalance** 既消除了大型消费组几十秒的集体停摆抖动，又通过「粘性（Sticky）」尽量保持原消费者继续持有原来的分区，保护了内存聚合状态与本地缓存不至于在每次扩容时作废重来。

## 多线程消费下的「最小连续前缀位点提交」

为了压低消费延迟，工程上常把单个分区拉到的一批消息丢进本地 Worker 协程池并发处理，此时极易出现「后面的 offset 已经写完库，前面的 offset 还在卡着调第三方接口」。若此时恰好触发 Rebalance 需要交回分区，提交位点必须遵循**最小连续前缀原则**：

```text 并发乱序完成与最小连续前缀位点推演
  Partition 0 收到连续消息： [offset=10] [offset=11] [offset=12]
  并发执行状态：                已完成      处理中       已完成

  此时触发 Rebalance，旧消费者必须在撤销回调中提交最后安全位点：
    - 若误提交 13：跳过了仍在处理中的 11，万一旧协程失败，11 永久丢失！（严重丢单）
    - 正确提交 11：表示 0..10 已全部落库，新实例从 11 重读；12 会被重投一次，由业务去重表拦截！
```

在 Go 代码中，为每个分配到的分区维护一个「在途位点管理表」，按连续前沿推进安全提交水位：

```go internal/consumer/offset_tracker.go · 按分区跟踪最小连续前缀安全位点
type OffsetTracker struct {
	mu       sync.Mutex
	nextSafe int64          // 当前可安全提交的下一条 Offset（小于它的已全部落库）
	doneSet  map[int64]bool // 暂存乱序提前完成的 Offset
}

func NewOffsetTracker(startOffset int64) *OffsetTracker {
	return &OffsetTracker{nextSafe: startOffset, doneSet: make(map[int64]bool)}
}

// MarkDone 状态推演（假设 startOffset=10）：
// 1) MarkDone(10) -> doneSet[10]=true -> 循环推进 nextSafe=11（返回 11）
// 2) MarkDone(12) -> doneSet[12]=true -> 11 未完成，循环不推进，仍安全返回 11！
// 3) MarkDone(11) -> doneSet[11]=true -> 连续打通 11 和 12，一口气推进到 13！
func (t *OffsetTracker) MarkDone(offset int64) int64 {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.doneSet[offset] = true
	for t.doneSet[t.nextSafe] {
		delete(t.doneSet, t.nextSafe)
		t.nextSafe++
	}
	return t.nextSafe
}
```

在收到分区撤销回调（Revoke Callback）时，应立刻停止向该分区的协程池派发新任务，给正在执行的在途任务留出几秒优雅收尾窗口（尽量让 `11` 跑完避免无谓重放），最后调用同步 `CommitOffsets` 提交 `nextSafe`，超时未完的直接交由新消费者安全重放。

## 独立练习

某分区刚拉取并并发处理 offset `10`、`11`、`12`，当前 `10` 与 `12` 已成功提交到 PostgreSQL，但 `11` 仍在等待外部响应。此刻发生 Rebalance 需要撤销该分区，最大安全提交位点是多少？如果误提交了 `13` 会引发什么事故？

## 参考解答

最大安全提交位点是 `11`（表示 `10` 已完成，下次恢复应从 `11` 开始读）。一旦误提交了 `13`，如果当前正在运行的 `11` 随后因超时或进程退出失败，接手该分区的新消费者只会从 `13` 往后读，导致第 `11` 号订单事件永久丢失。所以必须按分区维护连续完成前缀，同时让 `12` 的重放通过数据库去重安全跳过。

## 官方参考

- [Kafka · 消费者组与再均衡设计](https://kafka.apache.org/documentation/#design_consumerposition)
- [Kafka · 增量协作再均衡协议（KIP-429）](https://cwiki.apache.org/confluence/display/KAFKA/KIP-429%3A+Smooth+Consumer+Rebalance+with+Incremental+Cooperative+Rebalancing)
