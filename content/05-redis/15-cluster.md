---
id: cluster
title: Cluster 槽位与多键操作
summary: 单节点运行正常的 Lua 脚本迁到集群后出现 CROSSSLOT。
---

## 16384 个槽位与 {hash_tag} 规则

Sentinel 解决了单机高可用，但所有数据依然装在同一台主库内存里，写入并发与容量受限于单机。**Redis Cluster** 通过水平分片突破单机上限：整个集群固定划分为 **`16384`（0 ~ 16383）个哈希槽（Hash Slot）**，并把这些槽平均分配到多个主节点上。

客户端或节点默认按 `CRC16(key) % 16384` 计算每个键落在哪个槽里。这也带来一个常见坑：在单机跑得好好的 `MGET`、`Pipeline` 或多键 Lua 脚本（例如同时操作 `event:stock:42` 和 `event:bought:42`），迁到 Cluster 上立刻报错 `CROSSSLOT Keys in request don't hash to the same slot`——因为集群要求单条原子命令或 Lua 脚本涉及的所有键**必须位于同一个槽**！

```text Redis Cluster 16384 槽位分布与 {hash_tag} 同槽路由示意
全集群 16384 个槽: [ 0 ... 5460 ]        [ 5461 ... 10922 ]      [ 10923 ... 16383 ]
                   Node A (Master)        Node B (Master)         Node C (Master)

无标签: CRC16("event:stock:42")  % 16384 = 1201  (Node A)
        CRC16("event:bought:42") % 16384 = 9840  (Node B) ──▶ 不同槽! Lua 报 CROSSSLOT!

加 {hash_tag}: 只提取第一个非空 {...} 内容做 CRC16!
        CRC16("42") % 16384 <-- "event:stock:{42}"  (同槽!)
        CRC16("42") % 16384 <-- "event:bought:{42}" (同槽!) ──▶ 稳定路由到同一节点!
```

切忌为了偷懒给全站所有键打上同一个固定标签（比如 `{global}:...`），那会让所有数据强行挤进同一个槽、彻底失去集群分片意义，应按最小原子操作边界（例如按场次 `{eventID}` 或按用户 `{userID}`）精准包裹标签。

## MOVED vs ASK 重定向流程

Redis Cluster 不设中心代理（Smart Client 架构），客户端本地缓存着“槽位 → 节点”映射表。当集群扩缩容正在迁移槽位时，如果客户端发往了旧节点，服务端会返回两种不同的重定向指令：

```text MOVED (永久槽迁移完成) vs ASK (槽位正在迁移中) 重定向对比
1. MOVED 重定向 (槽位已彻底属于新节点):
   Client ──GET k──▶ Node A ──返回: -MOVED 8123 10.0.0.2:6379──▶ Client
   Client 刷新本地槽表(8123->Node B)，随后直接重发 GET k ────────▶ Node B (之后永远直接发 Node B)

2. ASK 重定向 (槽 8123 正在从 Node A 迁往 Node B，部分键已迁走):
   Client ──GET k──▶ Node A (未在 A 找到) ──返回: -ASK 8123 10.0.0.2:6379──▶ Client
   Client 不更新本地路由表! 仅对本次请求先发 ASKING 再发 GET k ──────────▶ Node B
```

`MOVED` 通知客户端“以后这个槽永久归别人了，请更新路由缓存”；`ASK` 只表示“这个槽还在搬家途中，碰巧你查的这一个键已经先搬过去了，本次带上 `ASKING` 临时去新节点取，不要提前刷新本地槽映射”。使用 `go-redis` 的 `ClusterClient` 时，驱动会自动处理 `MOVED` 与 `ASK` 重试，无需手动拼协议。

## 动手验证

在启用了 Cluster 模式的节点上，分别用相同和不同的 `{hash_tag}` 计算槽位号（单机容器未开启集群支持时也会提示未启用 Cluster，可使用三节点本地测试集群验证）：

```sh 对比 {hash_tag} 计算出的槽位编号
redis-cli -c CLUSTER KEYSLOT 'event:{42}:stock'
redis-cli -c CLUSTER KEYSLOT 'event:{42}:bought'
redis-cli -c CLUSTER KEYSLOT 'event:{43}:stock'
```

你会看到前两个键返回完全相同的槽位整数（因为只计算花括号内的 `42`），而 `{43}` 则落到了另一个槽里。

## 独立练习

1. `event:{42}:quota` 和 `event:{42}:used` 这两个键在 Redis Cluster 中一定会落在同一个节点上执行 Lua 脚本吗？
2. 某场演唱会爆火，开发嫌排查 `CROSSSLOT` 麻烦，干脆把全站订单和场次都加上 `{hot}` 标签，会引发什么故障？

## 参考解答

1. 是的。两者花括号内的非空片段都是 `42`，计算出的哈希槽必定相同，同一个槽必然归属同一个主节点，因此 Lua 多键原子脚本可以正常执行。
2. 全站所有带 `{hot}` 的键都会被钉死在唯一一个槽位和唯一一台主节点上，其余几台分片节点完全闲置，直接引发严重的数据倾斜（Hot Shard）与单机内存/带宽打满崩溃。应将标签粒度缩小到单场次 `{event_id}` 或单用户 `{user_id}`，且注意超大爆款单一 `{event_id}` 本身也可能形成局部热槽。

## 官方参考

- [Redis · Cluster 集群规范与槽位路由](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/)
- [Redis · CLUSTER KEYSLOT 命令](https://redis.io/docs/latest/commands/cluster-keyslot/)
