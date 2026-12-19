---
id: balancing
title: 负载均衡与长连接偏斜
summary: 讲透 HTTP/2 与 gRPC 下 L4 负载均衡为何失效，对比 L4 与 L7 代理及五种主流负载均衡算法（含 EWMA 与 P2C）。
---

## 为什么 HTTP/2 与 gRPC 下 L4 负载均衡会失效

线上把出票服务从 1 个 Pod 扩容到 4 个 Pod，但监控显示 **100% 的 gRPC 流量依然死死打在最老的 Pod A 上，新扩容的 B、C、D 几乎零流量**——最常见的原因就是中间件只配了 **L4（传输层）负载均衡**（例如 Kubernetes 默认的 `kube-proxy` `ClusterIP` 转发或云厂商 NLB）。

在 HTTP/1.1 时代，一条 TCP 连接同一时刻只能串行跑一个请求，并发高时客户端会不断建立新 TCP 连接；但在 **[HTTP/2](#read/http-version) 和 [gRPC](#read/grpc)** 下，客户端默认只建立 **1 条持久 TCP 长连接**，并在这条连接内部利用 Stream ID 多路复用并发跑成千上万个 RPC 请求。L4 负载均衡器只在 TCP 三次握手那一刻选一次后端并写死 NAT 转发规则，**只要这条长连接不断开，L4 根本看不懂里面跑的是多少个 HTTP/2 帧**，所有流量只能粘死在最早那台旧 Pod A 上！

```text L4（按 TCP 连接均衡）vs L7（按应用层请求/RPC 均衡）
1) L4 负载均衡（Nginx stream / LVS / kube-proxy ClusterIP）：
   gRPC Client ──[1 条复用 HTTP/2 长连接]──▶ L4 LB ──▶ 永远粘死转发给旧 Pod A！
                                                         (HPA 新扩容出 Pod B/C，新增节点流量依然为 0)

2) L7 负载均衡（Envoy 代理 / gRPC 客户端侧 LB + Headless Service）：
   gRPC Client ──▶ L7 代理拆开 HTTP/2 帧（或 Client 维护全部后端直连池）
                      ├─ RPC Req 1 (Stream 1) ──▶ 后端 A
                      ├─ RPC Req 2 (Stream 3) ──▶ 后端 B（新扩容实例立刻分摊流量）
                      └─ RPC Req 3 (Stream 5) ──▶ 后端 C
```

| 对比维度 | L4 传输层负载均衡（LVS / NLB） | L7 应用层负载均衡（Nginx / Envoy / Client LB） |
| --- | --- | --- |
| **路由决策粒度** | TCP/UDP 四元组（只在三次握手建连时选一次） | HTTP/1.1 请求、HTTP/2 Stream、gRPC Method |
| **TLS 与包解析开销** | 不解密 TLS、不解析应用帧，吞吐极高（微秒级） | 需终结 TLS 并解开应用层帧，消耗一定 CPU 与内存 |
| **HTTP/2 长连接表现** | 严重长连接偏斜，新扩容 Pod 几乎拿不到流量 | 每笔 RPC 独立路由分发，扩缩容与故障摘除实时生效 |
| **典型工程落地** | 入口第一跳承载千万级 TCP 并发，再把流量转给 L7 网关 | API 网关、Service Mesh（Envoy）、K8s Headless + 客户端 gRPC LB |

在 Kubernetes 集群内使用 gRPC 时，常见解法有三种：① 引入 Envoy / Linkerd 等 L7 代理拆帧分发；② 把 K8s Service 设为 `clusterIP: None`（Headless），让 gRPC 客户端直接拿到全部 Pod IP 自行维护连接池并轮询；③ 退一步在服务端开启 `MaxConnectionAge`（如 5 分钟强制优雅重连一次），让长连接定期重新散列。

## 五种主流负载均衡算法深度对比

选对均衡层级后，还要根据实例规格与请求耗时方差选择分配算法：

| 负载均衡算法 | 决策依据 | 核心优点 | 局限与适用场景 |
| --- | --- | --- | --- |
| **1. 轮询（Round-Robin）** | 依次轮流分发 | 零状态、实现最简单 | 假定机器同构且耗时相近，遇到慢节点继续傻喂流量 |
| **2. 加权轮询（Weighted RR）** | 按静态权重比例分配 | 适合 4C vs 8C 等异构配置集群 | 静态权重无法感知某台实例突发 GC 或局部慢查询 |
| **3. 最少连接 / 最少在途（Least Inflights）** | 选当前未完成活跃请求数最少的后端 | 自动避开正在堵慢请求的节点 | 需要扫描全部后端计数，超高并发下有维护和锁开销 |
| **4. EWMA（指数加权移动平均延迟）** | 结合历史响应耗时衰减均值与在途数算分（Peak EWMA） | **既看在途数也看实际延迟**，节点刚变慢就能迅速降权 | 需持续记录每次请求 RTT，半衰期窗口参数需调优 |
| **5. P2C（Power of Two Choices）** | 每次随机抽选 2 个后端，选其中负载/EWMA 更低的 | 数学证明仅抽 2 个即可大幅压低最大排队，`O(1)` 极低开销 | **大规模微服务默认首选**（Envoy、Linkerd 常用 `P2C + Peak EWMA` 组合） |

为什么 **`P2C + Peak EWMA`** 表现如此出色？假设节点 A 突然发生慢查询，耗时从 `10ms` 飙升到 `300ms`：普通轮询还会傻傻把 50% 的新请求继续喂给 A；而 EWMA 会让最近几笔 `300ms` 的权重大幅压过更早的 `10ms`，瞬间把 A 的预测延迟拉高 20 倍；随后每次 P2C 随机抽样抽到 A 和另一个健康节点时，都会毫不犹豫避开 A，直到 A 的积压排空恢复健康。

## 案例推演与排障指标

假设节点 A 正在处理 10 个各耗时 2 秒的慢导出请求，节点 B 正在处理 10 个各耗时 10ms 的普通下单请求：
- 如果使用普通轮询，A 和 B 会收到完全相同的请求到达率，A 的在途请求和排队延迟会越堆越高直到连接耗尽。
- 线上排障时应同时盯住三个指标：**每实例 TCP 连接数**、**QPS** 与 **在途请求数（In-flight）**。若连接数相近但 QPS 悬殊，说明 L4 没拆开 HTTP/2 超级长连接；若 QPS 相近但某台在途数飙升，说明该节点落入了慢查询、GC 或本地资源竞争，此时只有带延迟感知的 `P2C + EWMA` 才能迅速把新流量切走。

## 独立练习

1. 在「普通下单接口（平均 10ms）与历史报表导出（平均 2 秒）混跑在同一批实例上」的场景里，单靠把算法从轮询换成最少在途（Least Inflights）或 P2C 就能根治故障吗？还需要什么措施？

## 参考解答

不能彻底根治。首先负载均衡只能把后续流量尽量推向较空闲的实例，但如果两类业务共享同一个数据库主库连接池，报表慢查询照样会把主库拖垮，进而让所有实例一起变慢。工程上还必须配合**按业务隔离进程/连接池（[舱壁模式](#read/bulkhead)）**以及单独限制慢导出接口的并发预算，同时监测每实例的 QPS、在途请求数和 P99 尾延迟。

## 官方参考

- [gRPC · 负载均衡架构与长连接实践](https://grpc.io/docs/guides/custom-load-balancing/)
- [Envoy · 负载均衡算法与 P2C 策略说明](https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/upstream/load_balancing/load_balancers)
