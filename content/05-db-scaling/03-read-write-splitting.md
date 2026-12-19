---
id: db-read-write-splitting
title: 阶段二：读写分离、多可用区容灾与高可用切换
summary: 掌握一主多从复制机制、多可用区防脑裂拓扑、主从延迟治理、读己之写一致性路由与无损高可用切换闭环。
---

## 一主多从架构：数据复制与读写路由

当业务呈现典型的**读多写少**特征（如 8:2 或 9:1），缓存未命中的长尾查询与复杂聚合查询依然会把主库 CPU 打满、拖累写入延迟时，应进入阶段二——**一主多从读写分离与高可用**。这一阶段的核心能力由数据库内核、代理层与高可用管控面承担，对业务代码侵入极低。

底层的核心机制是主库将已提交变更顺序写入日志，从库异步或半同步拉取并重放（MySQL 依赖 `Binlog` → `I/O Thread` → `Relay Log` → 多线程 `SQL Worker`；PostgreSQL 则是 `walsender` 将 WAL 流式发送至 `walreceiver` 落盘重放，详见[读写分离与写后可见性](#read/replica)）。按 RPO（数据丢失容忍度）要求，复制协议分为三级：

1. **异步复制（Async）**：主库写完本地日志即返回客户端成功。吞吐最高，但主库突发宕机时未发出的日志会丢失（RPO > 0）。
2. **增强半同步复制（Lossless Semi-Sync，`AFTER_SYNC`）**：主库在存储引擎提交前，必须等至少一个从库收到 Binlog 并写入 Relay Log 返回 ACK 才完成提交。既保证主库宕机不丢已提交数据（RPO = 0），又避免“主库已提交但未同步前被其他会话读到幻读”；从库超时失联时自动降级为异步以保可用性。
3. **共识协议复制（MGR / Paxos / Raft）**：如 MySQL Group Replication、AliSQL X-Paxos。事务经多数派确认提交，天然具备零丢数与防脑裂能力。

上层读写流量路由有两种工程形态：

| 路由形态 | 代表方案 | 核心优势 | 核心代价 |
| --- | --- | --- | --- |
| **客户端 SDK 路由** | ShardingSphere-JDBC、应用内多数据源 | 直连数据库、无额外网络跳数、延迟最低 | 强耦合语言栈，连接数随应用实例膨胀，切流依赖配置推送 |
| **独立代理层路由** | ProxySQL、MySQL Router、云数据库 Proxy | **对业务透明**；统一管理连接池、自动感知延迟剔除节点、支持切主连接保持 | 增加一跳网络 RTT；Proxy 自身需集群化部署防单点 |

## 多可用区（Multi-AZ）容灾部署

同地域内不同可用区（AZ）具备独立电力、制冷与网络，专线光纤 RTT 通常仅 **0.5ms ~ 2ms**，是核心交易库部署高可用容灾的标准形态：

```diagram 多可用区（Multi-AZ）一主多从、就近读与防脑裂容灾拓扑
multi-az-ha-topology
```

生产上主要有两种 Multi-AZ 拓扑：

- **三可用区多数派架构（金融/核心首选）**：AZ-A 部署主库，AZ-B 部署备库，AZ-C 部署备库或轻量级仲裁节点（Witness），底层采用 Paxos / Raft / MGR。任一 AZ 整体断电或光纤中断，剩余两个 AZ 仍构成多数派自动选主，实现 **RPO = 0、RTO 秒级（通常 10~30 秒）**，从协议上杜绝脑裂。
- **两可用区主备 + 独立仲裁**：AZ-A 放主库与只读实例，AZ-B 放热备与只读实例，**高可用管控仲裁服务必须独立部署在第三区（AZ-C）**。若缺失第三方仲裁，两区断网时 AZ-B 会误判主库宕机强行升主，而 AZ-A 仍在接收旧写入，直接造成双主脑裂。

跨 AZ 部署的两个关键调优：一是依赖底层 **Group Commit（组提交）** 把同一毫秒内的几十上百个写事务合并为一次跨区网络往返，摊薄跨 AZ RTT；二是配置**同可用区就近读（Local AZ Read）**，让各区应用优先读本区只读节点，降低读延迟并节省跨区流量成本。

## 主从复制延迟治理

复制延迟的根因在于**主库多线程高并发写入，而从库重放受限于串行依赖、大事务或磁盘 I/O**。生产环境通常从四方面系统治理：

1. **开启基于 `WRITESET` 的多线程并行复制**：在 MySQL 8.0+ 启用 `binlog_transaction_dependency_tracking = WRITESET` 并配置与 CPU 核数匹配的 `replica_parallel_workers`。主库生成 Binlog 时记录每个事务修改行的 Hash 集合，只要两个事务不修改同一行，即便主库串行提交，从库也能高度并行重放，将常规延迟压低至毫秒级。
2. **严控大事务与在线无锁 DDL**：主库执行数十秒修改百万行的 `UPDATE` 会在提交瞬间产生巨量 Binlog，从库重放必然产生硬延迟。批量数据订正须拆小事务（每批 1000~5000 行并间隔数十毫秒）；大表加字段/加索引统一走 `gh-ost` 或 `pt-online-schema-change` 限速平滑执行。
3. **强制显式主键（`ROW` 格式规范）**：在 `binlog_format = ROW` 下，若表缺少主键或唯一索引，从库每重放一行修改都会触发全表扫描，几千条更新即可拖垮从库。所有业务表必须显式定义主键。
4. **硬件规格对齐与只读参数优化**：从库规格不可弱于主库（既扛并发读又追全部写）；对于**不参与高可用选主**的纯只读从库，可适当将 `innodb_flush_log_at_trx_commit` 放宽为 `2` 或 `0`，减少高频 `fsync` 争抢以提升回放速度。

## 读己之写（Read-Your-Writes）一致性路由

即使复制延迟压到 10 毫秒，用户下单后立刻跳转订单详情依然可能命中未追平的从库读到旧数据或 404。生产架构按业务一致性等级分级路由：

1. **强一致链路强制走主库**：支付回调、订单状态机流转、权限变更等核心读显式通过 Hint（如 `/* FORCE_MASTER */`）走主库；显式事务块 `BEGIN ... COMMIT` 内的读请求默认全部走主库。
2. **基于 GTID / LSN 水位的因果一致读（现代云代理主流）**：代理记录客户端写主库返回的最新 GTID/LSN，紧随其后的读请求路由到从库前先校验从库位点是否追平，未追平则执行短超时等待，超时后自动降级走主库：

```diagram 基于 GTID / LSN 水位的因果一致读（Read-Your-Writes）流程
gtid-session-consistency
```

3. **写后短窗口粘滞路由**：在无状态短连接场景无法维持数据库 Session 时，写主库成功后在 Redis 为该 `user_id` 写入 TTL 为 2~3 秒的路由标记，窗口期内该用户的读请求强制走主库。
4. **基于真实心跳的延迟摘除**：MySQL 原生 `Seconds_Behind_Master` 在断网或大事务传输期容易失真误报为 `0`。生产上常通过 `pt-heartbeat` 每秒向主库心跳表写时间戳，代理对比从库心跳时间差精确计算毫秒延迟；超阈值（如 500ms）立刻摘除出读池，全部超标降级回主库时需配合主库限流保护。

```sql MySQL 8.4 · 开启 WRITESET 并行复制与 GTID 水位等待
-- 从库开启行集合并行复制并保持提交顺序一致
SET PERSIST binlog_transaction_dependency_tracking = 'WRITESET';
SET PERSIST replica_parallel_workers = 8;
SET PERSIST replica_preserve_commit_order = ON;

-- 代理层在从库执行短超时水位等待（最多等 50ms；返回 0 已追平，返回 1 超时则降级主库）
SELECT WAIT_FOR_EXECUTED_GTID_SET('3E11FA47-71CA-11E1-9E33-C80AA9429562:1-1024', 0.05);
```

通过将并行复制与短超时水位降级结合，既能让 95% 以上的读流量留在从库分摊负载，又彻底杜绝用户写后读不到自己订单的体验故障。

## 高可用自动切换（Failover）闭环

一次安全无损的自动切换，必须严密闭环**故障探测 → 选主决策 → 旧主隔离（Fencing）→ 流量切换**四个环节（隔离原则另见[主备切换与阻断旧写入者](#read/failover)）：

1. **探测与选主**：外置管控（Orchestrator / MHA）由多节点 Raft 集群经多路径交叉探测主库与从库连通性，按最新 GTID 位点选新主；原生共识（MGR / Paxos / Raft）则由节点心跳与任期（Term）直接投票选主，确定性更高。
2. **旧主隔离防脑裂（Fencing）**：防止“假死”旧主恢复后继续接收残余写入造成数据分叉，生产需组合三重隔离——数据库层下发 `SET GLOBAL super_read_only = ON` 并 Kill 写连接；失联时基础设施层通过安全组断网或卸载云盘（STONITH）；协议/代理层校验 **Epoch / Term** 拒收旧任期写入。
3. **流量无感切换对比**：

| 切流方式 | 实现机制 | 优缺点与适用场景 |
| --- | --- | --- |
| **VIP 漂移** | Keepalived / HAVIP 将虚拟 IP 漂移到新主网卡 | 切换快（秒级），但受限于二层网络难跨 AZ，需主动清理旧 TCP 连接 |
| **内网 DNS** | 更新域名 A 记录指向新主 IP | 天然支持跨 AZ，但极易受 OS、JVM 等多层 DNS 缓存拖累，RTO 不可控 |
| **代理层切流（首选）** | 管控面通知无状态 Proxy 集群刷新后端路由 | **支持跨 AZ 与秒级切流**；高级 Proxy 可在切主 2~5 秒内挂起写请求（Connection Holding），待新主就绪后无缝重放 |

## 独立练习

1. 两可用区部署一主一备时，为什么高可用仲裁服务绝不能部署在主库所在的 AZ-A 或备库所在的 AZ-B 中？
2. 某业务表在 `binlog_format = ROW` 模式下漏建主键，批量更新 5000 行后从库延迟暴涨至十几分钟，背后的执行机制是什么？

## 参考解答

1. 若仲裁放在 AZ-A，AZ-A 断电时主库与仲裁同时失联，AZ-B 无法触发自动切主；若放在 AZ-B，当两区光纤中断发生网络分区时，AZ-B 的仲裁误判主库宕机强行升主，而 AZ-A 旧主仍在接收写流量，直接引发双主脑裂。仲裁必须独立部署在第三区 AZ-C。
2. `ROW` 格式下 Binlog 记录每一行的镜像变更。由于目标表既无主键也无唯一索引，从库每重放一条行更新事件就必须执行一次全表扫描定位该行，5000 次全表扫描瞬间把从库回放线程彻底堵死。

## 官方参考

- [MySQL · 半同步复制原理与配置](https://dev.mysql.com/doc/refman/8.4/en/replication-semisync.html)
- [MySQL · WRITESET 多线程并行复制参数](https://dev.mysql.com/doc/refman/8.4/en/replication-options-binary-log.html#sysvar_binlog_transaction_dependency_tracking)
- [MySQL · Group Replication 高可用架构](https://dev.mysql.com/doc/refman/8.4/en/group-replication.html)
- [GitHub · gh-ost 在线无锁表结构变更工具](https://github.com/github/gh-ost)
