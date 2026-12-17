---
id: wal
title: WAL、提交确认与崩溃恢复
summary: 订单已提交，数据页还没写回磁盘，断电后如何恢复？
---

## 为什么提交时不必立刻把数据页刷盘

一笔下单会同时修改库存页、订单页和多个 8 KiB B+Tree 索引页，这些数据页在磁盘文件上的物理位置完全分散。如果每次 `COMMIT` 都要求把这些分散的脏页直接刷回磁盘，就会触发大量**随机写 I/O**：传统机械硬盘随机写只有约 100~200 IOPS，即便是 NVMe SSD，高频小块随机覆写也会引发严重的写放大与擦写排队；相比之下，往单一文件末尾**顺序追加写入**能够跑满磁盘顺序带宽，吞吐与前者相差可达上百倍。

PostgreSQL 的解法是 **WAL（Write-Ahead Logging，预写日志）**：修改数据页时只改内存里的 Shared Buffers 就够了，但描述这次修改的日志记录必须在数据页落盘之前**顺序写入** `pg_wal/` 目录下的 WAL 段文件（默认每个段文件 **16 MiB**）并刷盘（`fsync`）。多个并发事务的提交还能合并在同一次刷盘系统调用中完成（Group Commit，成组提交），把多次随机 I/O 变成一次顺序追加。

```text WAL 段文件、Checkpoint 重做点与崩溃恢复完整链路
1. 修改阶段 (纯内存操作):
   UPDATE / INSERT ──▶ 修改 Shared Buffers 8KiB 脏页 (此时数据页暂不刷盘)
                   ──▶ 同时把字节级变更 (及必要的 Full Page Image) 追加到 WAL Buffer

2. 提交确认 (顺序 I/O + 成组提交):
   COMMIT ──▶ WAL Buffer 顺序写入当前 16MiB WAL 段文件 (如 00000001000000000000001A) 并 fsync
          ──▶ 立刻向客户端返回 "提交成功"

3. 异步落盘 (后台 Checkpoint 推进 Redo 起点):
   Checkpointer ──▶ 平滑将脏页刷回堆表与索引文件 ─▶ 写入 Checkpoint 记录并记录 Redo LSN
                ──▶ 旧 WAL 段文件在确认不再需要后才会被回收或归档

4. 断电重放 (重启崩溃恢复):
   读 pg_control 找到最近成功 Checkpoint 的 Redo LSN
   ──▶ 从 Redo LSN 开始顺序扫描后续 WAL 段文件
   ──▶ 重放已提交事务的页修改 (Redo)，未提交事务因没有 COMMIT 记录而被自然忽略
```

## 半页写（Torn Page）与 Full Page Writes 原理

理解 WAL 时，初学者最容易忽略一个底层硬件差异：PostgreSQL 的一个数据页固定是 **8 KiB**，而操作系统文件系统的页缓存块通常是 **4 KiB**，底层存储扇区甚至可能是 **512 B**。

当后台 Checkpointer 正在把一个 8 KiB 脏页写回磁盘时，如果刚写了前 4 KiB 突然断电，磁盘上就会留下“前半页是新数据、后半页是旧数据”的**半页写（Torn Page / 裂页）**损坏状态。此时如果重启只按 WAL 里的“增量修改日志”（例如“把偏移 5000 处的库存减 1”）去重放，面对一个已经结构错乱的半毁页面，重放会直接失败甚至破坏数据！

为此 PostgreSQL 默认开启 `full_page_writes = on`：

1. **每次 Checkpoint 之后，某个 8 KiB 数据页第一次被修改时**，WAL 不会只记增量，而是把**整个 8 KiB 页面的完整镜像（Full Page Image，简称 FPI）**写进 WAL；
2. 同一轮 Checkpoint 周期内，该页后续再被修改，就只记录轻量级增量字节变化；
3. 万一发生半页写，恢复时先用 WAL 里的完整 8 KiB 镜像覆盖整页修复结构，再继续按顺序重放后面的增量记录。

代价是每次 Checkpoint 刚过时 WAL 写入量会短暂变大（即“Checkpoint 尖峰”）。因此生产环境不应把 `checkpoint_timeout` 或 `max_wal_size` 设得过小：如果每 30 秒就触发一次 Checkpoint，大量热页反复写入 8 KiB FPI 反而会撑爆 WAL 磁盘与主从带宽；通常保持 `checkpoint_timeout = 10min ~ 15min` 并配合 `checkpoint_completion_target = 0.9`，让后台 Checkpointer 在 90% 的周期内均匀平滑刷盘。

## `synchronous_commit` 五档权衡与 LSN 观测

WAL 是一条无限递增的字节流，**LSN（Log Sequence Number，日志序列号）** 就是某条日志在这条字节流中的 64 位偏移地址（形如 `0/1A3F208`）。决定“提交时要等日志落到哪一步才返回成功”的核心开关是 `synchronous_commit`（与全局强保护开关 `fsync` 配合）：

| 参数值 | 返回客户端成功前必须等待到哪一步 | 性能与数据丢失风险（RPO） | 适用场景 |
| --- | --- | --- | --- |
| `on`（默认） | 本地 WAL `fsync` 落盘；若配了同步备库，还需等备库写盘并 `fsync` | 安全性高，单机断电不丢已提交事务 | 订单、扣款、库存等核心交易（强烈推荐） |
| `remote_apply` | 本地落盘 + 同步备库不仅收下 WAL，还要**完成重放**使其对只读查询立即可见 | 延迟最高，但保证主备切换后立刻读到最新提交 | 强读写分离一致性场景 |
| `remote_write` | 本地落盘 + 同步备库已写入 OS 页缓存（但尚未调 `fsync`） | 主备双机同时断电可能丢数据，单进程崩溃安全 | 对延迟敏感且双机跨机房独立供电 |
| `local` | 只等**本机** WAL `fsync` 落盘，不等同步备库 | 本机宕机且备库未收到时会丢最近提交 | 跨地域异步备库、允许主库本地持久即可的业务 |
| `off` | 不等本机 `fsync`，写入 WAL Buffer 即返回（后台 `wal_writer_delay` 定期刷盘） | 吞吐最高，但进程崩溃会丢失最近约 `200ms~600ms` 已确认提交 | 可重算的日志、点击流埋点；**严禁用于交易** |

> [!WARNING]
> **切勿关闭全局 `fsync = off`**：`synchronous_commit = off` 只在数据库或主机异常崩溃时丢失最后不到一秒的提交，数据页结构本身仍有一致性；而 `fsync = off` 会让所有 Checkpoint 刷盘也失去持久化保证，断电后极易导致整个数据库文件损坏无法启动！更合理的做法是在会话级别临时设置 `SET LOCAL synchronous_commit = off;` 给纯埋点写入加速，而全局依然死守 `on` 与 `fsync = on`。

在本地 PostgreSQL 会话中运行下面语句，实时对比 WAL 写入与刷盘进度：

```sql 查看 WAL 持久性参数与 LSN 推进差值
SHOW synchronous_commit;
SHOW fsync;
SHOW full_page_writes;
SHOW max_wal_size;
SELECT pg_current_wal_insert_lsn() AS insert_lsn,
       pg_current_wal_write_lsn()  AS write_lsn,
       pg_current_wal_flush_lsn()  AS flush_lsn,
       pg_wal_lsn_diff(pg_current_wal_insert_lsn(), pg_current_wal_flush_lsn()) AS pending_flush_bytes;
```

三个 LSN 分别代表“日志刚插入 WAL Buffer 的位置”“已 `write()` 给操作系统页缓存的位置”和“已通过 `fsync` 落入持久磁盘的位置”。高并发时 `insert_lsn` 略领先 `flush_lsn` 很正常；如果连续采样发现 `pending_flush_bytes` 持续飙高且提交耗时抖动，通常说明磁盘顺序写能力达到瓶颈、或者 Checkpoint 太频繁触发了过量 FPI 写入。

## 常见认知误区排查

- **误区一：“WAL 越少越好，把 `checkpoint_timeout` 调成 1 分钟就能减少恢复时间”**：过于频繁的 Checkpoint 会导致每次之后所有热页重新写入完整的 8 KiB FPI，反而成倍放大 WAL 体积并拖垮主从复制。
- **误区二：“`pg_wal/` 目录快满时直接手动 `rm` 删几个旧 WAL 文件”**：绝对禁止手动删除 `pg_wal/` 下的文件！如果主库因为复制槽（Replication Slot）卡死或 `archive_command` 失败导致旧 WAL 无法回收，强行删文件会直接导致重启崩溃无法恢复。正确做法是排查卡住的复制槽或归档脚本。

## 独立练习

1. 如果观察到主库上 `pg_current_wal_insert_lsn()` 与 `pg_current_wal_flush_lsn()` 完全相等，能否证明异地备库也已经收到了这笔订单？如果此时主库宕机并立刻提升备库，有什么风险？
2. 某业务为了提升并发下单 TPS，把数据库全局参数改成了 `synchronous_commit = off` 与 `full_page_writes = off`。请分别指出这两个改动在断电时会带来什么性质完全不同的灾难？

## 参考解答

1. 不能。这两个函数只反映**本机主节点**的 WAL 写入与刷盘进度。在异步流复制或 `synchronous_commit = local` 下，备库可能尚未接收或重放这段 WAL，强行提升备库为主库会永久丢失已经向用户确认成功的订单。真实架构必须把本地持久性、同步副本策略（`synchronous_standby_names`）与可容忍的 RPO 指标一并核对清楚。
2. `synchronous_commit = off` 会导致断电前几百毫秒内已返回“下单成功”的事务在重启后凭空消失（丢数据，用户付了钱却查不到订单）；而 `full_page_writes = off` 则更加致命——一旦断电瞬间刚好有脏页正在做半页写，整个表或索引的数据页物理结构就会损坏，重启重放 WAL 时可能直接报错崩溃，甚至需要从历史备份全库恢复。

## 官方参考

- [PostgreSQL · WAL 预写日志原理](https://www.postgresql.org/docs/current/wal-intro.html)
- [PostgreSQL · WAL 配置与刷盘参数](https://www.postgresql.org/docs/current/wal-configuration.html)
- [PostgreSQL · 异步提交与持久性权衡](https://www.postgresql.org/docs/current/wal-async-commit.html)
