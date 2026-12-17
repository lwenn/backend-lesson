---
id: discovery
title: 服务发现与租约过期
summary: 对比客户端与服务端服务发现模式，结合 Docker etcd 演练 Lease 租约续期与基于修订号（Revision）的增量 Watch。
---

## 客户端服务发现 vs 服务端服务发现

微服务扩容到几十个实例后，硬编码 IP 列表会立刻失效。通常有两种服务发现架构：

```text 客户端服务发现 vs 服务端服务发现
1) 客户端服务发现（如 gRPC + etcd）：
   [服务实例] ──1. Lease 注册/续租──▶ [etcd 注册中心] ◀──2. Get 快照 + Watch 增量── [调用方 SDK]
                                                                                     │
                                                                 3. 本地内存选址直连 ──┴──▶ [服务实例]

2) 服务端服务发现（如 Kubernetes Service / Nginx / ALB）：
   [调用方] ──▶ [固定虚拟 IP / LB 网关] ──▶ [LB 查询控制面并转发] ──▶ [健康后端实例]
```

在客户端服务发现模式中，节点上线时向注册中心写入一条**绑定租约（Lease）**的地址并周期续租；如果节点突然 `kill -9` 崩溃来不及主动注销，只有等到租约到期，注册中心才会自动删掉这条地址。再加上变化通过网络推给调用方也需要时间，**注册表状态与节点实际可服务状态之间始终存在传播窗口**。

## 动手验证：Docker 启动 etcd 并演练 Lease + Watch

先用一行命令在本地拉起单节点练习版 `etcd`（仅限本地学习，未开启 TLS 鉴权）：

```sh 终端 · 启动单节点 etcd
docker run -d --name goticket-etcd -p 2379:2379 \
  quay.io/coreos/etcd:v3.5.17 \
  /usr/local/bin/etcd --listen-client-urls http://0.0.0.0:2379 --advertise-client-urls http://127.0.0.1:2379
```

接下来演练服务注册的两个关键动作：**带租约写入（`lease grant` + `put --lease` + `keep-alive`）**，以及客户端如何**通过全局修订号 `revision` 无缝衔接全量快照与增量监听（`watch --rev`）**：

```sh etcdctl · 租约注册与无间隙监听（需要 jq）
# 1. 申请一个 15 秒租约并绑定节点地址
LEASE_ID=$(docker exec goticket-etcd etcdctl lease grant 15 | awk '{print $2}')
docker exec goticket-etcd etcdctl put /demo/tickets/a 127.0.0.1:8080 --lease="$LEASE_ID"

# 2. 另开终端保持续租（按 Ctrl+C 中断续租后约 15 秒，键会自动消失）：
# docker exec goticket-etcd etcdctl lease keep-alive "$LEASE_ID"

# 3. 客户端拉取全量快照并记录当前 revision
snapshot=$(docker exec goticket-etcd etcdctl get /demo/tickets/ --prefix -w json)
rev=$(printf '%s' "$snapshot" | jq -r .header.revision)

# 4. 模拟“拿到快照后、建立 Watch 前”发生了一次节点下线
docker exec goticket-etcd etcdctl del /demo/tickets/a

# 5. 从 rev+1 开始 Watch，绝不会漏掉第 4 步那次删除事件！
docker exec goticket-etcd etcdctl watch /demo/tickets/ --prefix --rev="$((rev+1))"
```

`etcd` 为每次数据变更分配单调递增的 `revision`。如果在获取快照与建立 `watch` 之间刚好有实例下线，由于我们传入了 `--rev="$((rev+1))"`，依然能补收到这期间错过的 `DELETE` 事件；而如果客户端断网太久、服务端已经执行过历史压缩（Compaction），`watch` 会返回 `ErrCompacted`，此时必须丢弃旧起点，重新拉取全量快照再订阅。

## 独立练习

如果客户端先用 `get` 拉取一次当前列表，随后直接执行不带 `--rev` 参数的 `etcdctl watch /demo/tickets/ --prefix`（默认从当前最新修订号开始监听），在 `get` 返回之后、`watch` 连上之前刚好发生了一次节点删除，调用方会遇到什么后果？

## 参考解答

调用方会彻底错过那次 `DELETE` 事件，在本地连接池里**永久保留一个已经下线的僵尸 IP**，直到后续手动重启或做全量对账。因此必须把快照响应的 `header.revision + 1` 作为 `Watch` 的严格起点，并周期性核对全量快照，同时配合调用方的失败摘除（健康检查/熔断）防止流量持续打向死节点。

## 官方参考

- [etcd · Watch、Lease 与修订号 API 指南](https://etcd.io/docs/v3.6/learning/api/)
