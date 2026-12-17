---
id: raft
title: Raft 的任期与提交点
summary: 理解 Raft 随机化选举超时打破平票、Log Matching 与 Leader Completeness 不变量，以及 ReadIndex 与 LeaseRead 优化。
---

## 三态角色与「随机化选举超时」如何打破平票

Raft（etcd、CockroachDB 与 TiKV 底层核心共识算法）把复杂的一致性问题拆解为**领导者选举**与**日志复制**。每个节点永远处于 `Follower`、`Candidate` 或 `Leader` 三种状态之一，所有消息都携带单调递增的逻辑任期号 `Term`（只要见到比自己更高的 `Term`，旧 Leader 必须立刻退回 `Follower`）。

```text Raft 三态转换与随机化超时打破 Split Vote
  启动默认 ──▶ [Follower] ──(随机选举超时未收心跳, Term+1)──▶ [Candidate]
                  ▲                                               │  │
                  │ 发现更高 Term 或合法新 Leader                  │  └─ 选票瓜分(Split Vote)：随机退避后 Term+1 重选
                  │                                               ▼ (获得多数派选票)
                  └────────────────────────────────────────── [Leader]（周期发心跳，处理读写）

为什么不能用「固定超时」或「按节点编号人工指定主」？
  假设 4 个节点全部固定 200ms 超时：旧 Leader 挂掉 200ms 后 4 台节点同时变 Candidate、各自投自己 1 票，
  凑不够多数派（3 票）──▶ 下一轮又同时超时同时平票死锁！
  解法：给每个节点分配随机区间（如 150ms ~ 300ms），先醒来的节点趁别人还在睡时迅速收齐多数派选票！
```

## 两大核心安全性不变量：Log Matching 与 Leader Completeness

为什么 Raft 敢向调用方承诺「一旦返回成功，已提交的订单日志绝不丢失、各节点状态机绝不分叉」？全靠以下两条数学不变量死守防线：

1. **Log Matching（日志匹配性质）**：如果两个节点日志在相同的 `Index` 位置拥有相同的 `Term`，那么**它们从 `0` 到该 `Index` 的整段前缀日志必然一模一样**。Leader 发 `AppendEntries` 时会附上上一条日志的 `(prevLogIndex, prevLogTerm)`；Follower 只有检查本地对应位置完全吻合才会接收新日志，否则拒绝并要求 Leader 步步向前回退，直到对齐共同前缀才覆盖后续冲突条目。
2. **Leader Completeness（领导者完备性）**：任何已经在某个任期提交（Committed）的日志，必然存在于后续所有合法新 Leader 的日志中。投票时 Follower 会执行**日志新旧检查**：先比最后一条日志的 `Term`，`Term` 更大者胜；若 `Term` 相同，日志更长者胜。由于旧已提交日志至少存在多数派节点上，而新 Leader 又必须拿到多数派选票，两个多数派的交集节点会拦住日志不够新的候选者。

## 复制、提交点与覆盖未提交尾部推演

一个写请求进入 Raft 集群后经历三步：① Leader 把命令追加到本地日志（尚未提交）；② 通过 `AppendEntries` 复制给 Follower；③ 收到包含自己在内的多数派确认后，推进**提交点（`commitIndex`）**并应用到业务状态机。

```text 5 节点网络分区恢复后的日志覆盖推演（索引 40 已在 Term 6 提交）
分区期间（A,B 被隔离在少数侧，C,D,E 在多数侧选出 Term 7 的新 Leader C）：
  A, B: [idx=40, T6: 已提交] ─┬─ [idx=41, T6: 订单 X (未达多数派，未提交)]
  C,D,E:[idx=40, T6: 已提交] ─┴─ [idx=41, T7: 订单 Y (已在多数派复制并提交)]

网络恢复后，C 向 A,B 发 AppendEntries(prevLogIndex=40, prevLogTerm=6)：
  A, B 发现 T6 < T7 立刻退回 Follower，对齐公共前缀 idx=40 后，删掉冲突未提交的 X，覆盖写入 Y！
```

| 节点集合 | 分区恢复前 idx=41 | 已知提交点 `commitIndex` | 分区恢复后状态 |
| --- | --- | --- | --- |
| A、B（少数侧） | 任期 6 的订单 X | `40` | 删掉冲突未提交尾部 X，接收并提交 Y |
| C、D、E（多数侧） | 任期 7 的订单 Y | `41` | 保持 Y，并向 A、B 同步提交点 |

所以对客户端而言，发给旧 Leader A 的请求超时后只能判定为「结果未知」——它既可能已提交只是回包丢了，也可能像 `X` 一样被新任期覆盖掉。重试必须带上稳定的请求幂等号，防止恢复后同一笔下单执行两次。

## 加速线性一致读：ReadIndex vs LeaseRead

当旧 Leader A 刚被断网隔离、还没收到新任期消息时，如果直接读它本机内存会读到过期数据。能不能既保证线性一致读，又不必让每次读请求都写一条磁盘日志走共识？

```text ReadIndex（轻量心跳确认）vs LeaseRead（租约免心跳读）
1) ReadIndex（etcd 默认方案，安全且省去写盘）：
   Client ──▶ Leader 记下当前 commitIndex 为 readIndex
                ├─▶ 向多数派发一轮极轻量空心跳（不写 WAL 磁盘！只确认“我还合法”）
                └─▶ 等待本地状态机 apply 到 readIndex ──▶ 直接读本地内存返回！

2) LeaseRead（追求极致读吞吐，强依赖物理时钟边界）：
   Leader 靠上次多数派心跳计算出一小段安全租约期（Lease，已扣除最大时钟漂移余量），
   在租约期内免去心跳 RTT 直接读本地内存返回。
   风险警戒：若 Leader 宿主机发生数秒 GC 停顿或 VM 挂起，本地时钟判断失准，存在极微小陈旧读风险！
```

因此涉及账号余额、分布式锁校验等绝对不能读错的场景，应优先选用不依赖物理时钟准确性的 `ReadIndex`（详见[时钟偏差与因果关系](#read/clock-skew)）。

## 独立练习

上文分区场景中，旧 Leader 所在的少数侧（A、B）能向客户端承诺下单写入成功吗？如果允许少数侧提供只读查询，必须满足什么条件？

## 参考解答

绝不能提交新的写入，因为无法凑齐多数派确认。少数侧如果要提供读取，只能明确声明为「允许过期的弱一致/快照读」（例如仅用于浏览非关键历史快照）；任何要求线性一致性的读取（如扣款前查最终余额或订单终态核验）都必须路由给当前持有多数派心跳确认的合法 Leader 并经过 `ReadIndex` 校验。

## 官方参考

- [Raft 论文 · 寻找易于理解的一致性算法（PDF）](https://raft.github.io/raft.pdf)
- [etcd · 线性一致读与 ReadIndex 语义](https://etcd.io/docs/v3.6/learning/api_guarantees/)
