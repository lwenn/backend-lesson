---
id: redis-loop
title: 事件循环与慢命令
summary: 订单缓存只有一条昂贵命令，为什么所有读请求都开始排队？
---

## 单线程命令执行 + 多线程网络 I/O

Redis 之所以常被称作“单线程”，核心是指**所有命令的内存解析执行都在唯一主线程的事件循环（Event Loop）中串行推进**。自 Redis 6.0 起虽然引入了 `io-threads` 多线程并发处理网络包的读取解析与响应写回，但命令逻辑本身依然不跨线程并发执行——这也正是 Redis 无需加锁就能保证单命令原子性的根本原因：

```text Redis 6.0+ 事件循环与 I/O 多线程架构
客户端连接 ──▶ [I/O Threads (多线程)] ──▶ 读请求、解析 RESP 协议
                                                │
                                                ▼
               [主线程 Event Loop (单线程串行执行命令)]
                 ├── 1. GET event:1        (0.02 ms)
                 ├── 2. KEYS * / 大 HGETALL (25.00 ms) ◀── 独占主线程！后面全部排队！
                 └── 3. SET order:99 ...   (被动等待 25 ms 后才轮到它)
                                                │
                                                ▼
               [I/O Threads (多线程)] ──▶ 并发把回复写回 Socket
```

算一笔简单的账：假如一条 `O(N)` 慢命令在主线程执行了 `25ms`，而当前系统每秒涌入 `4,000` 个请求，那么在这 `25ms` 窗口期内新到达的 `4000 × 0.025 = 100` 个完全无辜的 `GET` 请求全部都要排在它后面等待！此时整台服务器的 8 核 CPU 监控可能只有 15%（1 个核跑满 100%，其余 7 核几乎闲着），但客户端看到的 P99 延迟却已经雪崩。

## O(N) 危险命令与安全替代对照表

排查 Redis 卡顿，首先要禁止在主线上对大集合执行线性复杂度操作：

| 危险操作（阻塞主线程） | 原因 | 生产安全替代方案 |
| --- | --- | --- |
| `KEYS pattern*` | 一次性全库扫描 | 用 `SCAN` 游标分批扫描（每次几十条） |
| `DEL huge_key`（百万元素集合） | 同步在主线程逐个释放内存 | 用 `UNLINK huge_key`（只摘除键名，内存交给后台异步线程释放） |
| `FLUSHALL` / `FLUSHDB` | 同步清空全库内存 | 加 `ASYNC` 修饰：`FLUSHDB ASYNC` |
| `HGETALL` / `SMEMBERS` / `LRANGE 0 -1` | 大集合一次全量遍历并构造超大回包 | 改用 `HSCAN` / `SSCAN` 或限定长度的分页 `LRANGE 0 49` |

## 动手验证

通过下面三条观测命令，对比 Redis 内部命令执行耗时与延迟事件：

```sh 检查 Redis 命令统计与慢日志
redis-cli INFO commandstats
redis-cli SLOWLOG GET 10
redis-cli LATENCY LATEST
```

注意理解各指标的统计边界：

- `INFO commandstats` 按命令类型汇总调用次数与总执行微秒数（`usec_per_call`），适合在压测前后两次采样做差值；
- `SLOWLOG` 只记录**命令在主线程实际执行**超过 `slowlog-log-slower-than`（默认 10,000 微秒 = 10ms）的条目，**不包含**客户端连接池排队等待和网络往返时间；
- `LATENCY LATEST` 需要提前开启 `latency-monitor-threshold`（如 `CONFIG SET latency-monitor-threshold 10`）才会记录耗时尖刺。

## 独立练习

1. 某条未加限制的 `SMEMBERS` 命令在主线程独占执行了 `40ms`，同一时刻应用侧每秒发出 `5,000` 次请求，大约会影响多少条后续请求的排队延迟？
2. 如果线上客户端大量报 Redis 超时，但查 `SLOWLOG LEN` 却为 `0`，问题还可能出在哪里？

## 参考解答

1. `5000 × 0.04 = 200` 条请求会直接排在这条慢命令后面，哪怕它们本身只需 20 微秒。
2. 绝对不能仅凭 `SLOWLOG` 为空就排除 Redis 链路！`SLOWLOG` 不计网络与序列化耗时：大 Key 响应（例如单次 `GET` 10MB 数据本身只需 1ms 内存拷贝，但通过带宽打满网络发回客户端要 200ms）、宿主机虚拟化抖动、或者应用侧连接池 `PoolSize` 过小导致协程在本地排队，都不会进 `SLOWLOG`。必须结合客户端耗时分布、`INFO stats` 出口流量与连接池等待时间一起排查。

## 官方参考

- [Redis · 延迟诊断与事件循环优化](https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/latency/)
- [Redis · SLOWLOG 慢查询日志](https://redis.io/docs/latest/commands/slowlog-get/)
