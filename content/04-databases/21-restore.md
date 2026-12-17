---
id: restore
title: 备份、恢复演练与业务核对
summary: 备份任务每天成功，能保证误删后 15 分钟内恢复吗？
---

## RPO、RTO 与时间点恢复（PITR）原理

没有演练过的备份等于没有备份。制定灾难恢复目标时，必须先拆清两个量化指标，绝不能只盯着“备份脚本昨晚有没有跑成功”：

| 指标 | 全称 | 衡量问题 | 决定手段 |
| --- | --- | --- | --- |
| **RPO** | Recovery Point Objective（恢复点目标） | 最多允许丢失多少数据（如 0 秒 / 5 分钟 / 24 小时）？ | 全量快照频率 + 连续 WAL 归档频率 |
| **RTO** | Recovery Time Objective（恢复时间目标） | 从事故发生到业务恢复可用，最多容忍停机多久？ | 备份拉取耗时 + WAL 重放速度 + 业务核对与切流耗时 |

如果每天只做一次全量备份，那么事故发生在次日凌晨 01:59 时，最多会丢失整整 24 小时的数据。想要在“误执行 `DROP TABLE` 或不带 `WHERE` 误删全表”后恢复到事故前的最后一秒，必须依靠 **PITR（Point-In-Time Recovery，时间点恢复）**：**一致的物理基础备份 + 连续 WAL 归档**。

```text PITR 时间点恢复时间轴（恢复到误删前 1 秒）
02:00 全量物理基础备份 (pg_basebackup)
  │
  ├── archive_command 持续把写满的 16MiB WAL 段归档到对象存储: [02:00..09:59]
  │   (配合 archive_timeout=60s，确保低流量时也最多每分钟归档一次未满段)
  │
09:59:59  ◀── 设定恢复停止目标: recovery_target_time = '2026-06-01 09:59:59'
10:00:00  ✖── 误操作执行 DROP TABLE orders; (此 LSN 之后的 WAL 不再重放!)
  │
恢复路径: 拉起隔离新实例 ─▶ 解压 02:00 基础备份 ─▶ 按序拉取并重放 02:00~09:59:59 WAL ─▶ 业务核对后切流
```

## 逻辑备份 vs 物理基础备份选型对照

PostgreSQL 生产体系最常用的两类备份工具定位完全不同，往往需要配合使用：

| 对比维度 | 逻辑备份（`pg_dump` / `pg_restore`） | 物理基础备份（`pg_basebackup` + WAL 归档） |
| --- | --- | --- |
| **工作原理** | 启一个 `REPEATABLE READ` 只读事务，按表导出建表 DDL 与数据行 | 直接拷贝底层数据目录文件块与表空间，记录起始 Checkpoint LSN |
| **一致点与 RPO** | 只能恢复到**导出开始那一瞬间**（无法叠加 WAL 做时间点恢复） | 配合连续 `archive_command`，可实现**秒级任意时刻 PITR** |
| **恢复速度与体量** | 大库导出慢、恢复时需重建全部 B+Tree 索引与约束，百 GB 级耗时数小时 | 直接拷贝物理文件与索引块，大库恢复速度通常快一个数量级 |
| **跨版本与细粒度** | 支持跨大版本升级（PG 14 → 17）、支持单独恢复某一张表 | 要求**主版本号与 CPU 架构严格一致**，恢复粒度为整个集群实例 |

对于几十 GB 以上的核心交易库，必须用 `pg_basebackup`（或云厂商物理快照）+ WAL 归档兜底容灾；而 `pg_dump` 非常适合做小库迁移、跨版本升级或上线重大变更前给单张核心表留一份快速回退副本。

## 完整 PITR 恢复配置与五步操作清单

真正发生误删或物理损坏时，严禁直接往原生产实例上覆盖恢复（避免把仅存的未归档本地 WAL 也一起覆盖销毁），应严格走完五步标准化操作：

1. **止血与保护现场**：立刻暂停受影响业务的写入流量（切维护页或吊销应用写权限），同时保留原库磁盘或挂载只读快照，抢救原库 `pg_wal/` 里尚未触发 `archive_command` 的最新日志。
2. **拉起隔离恢复实例并写入 PITR 参数**：在一台干净实例解压最近一次物理基础备份，在数据目录创建空文件 `recovery.signal` 声明进入时间点恢复模式，并在 `postgresql.auto.conf` 配置目标时间与暂停策略（推荐设 `recovery_target_action = 'pause'`，在确认数据无误后再手动执行 `SELECT pg_wal_replay_resume();` 晋升为可写主库并切换新时间线 Timeline）。
3. **验证环境与禁发外部通知**：**务必保持新实例上的异步 Worker、发件箱消费者、定时对账/通知任务处于禁用状态**，避免重放历史数据时向真实用户重复发短信、退款或推送 MQ 消息。
4. **运行业务守恒 SQL 核对**：不仅看表在不在，必须核对订单总数、库存守恒、资金流水等业务不变量。
5. **外部对账与切流**：与第三方支付/渠道账单核对“恢复点前后几秒内已扣款但库内未落单”的边缘交易，补单或退款闭环后，更新应用 DSN 切流并恢复后台 Worker。

```ini postgresql.auto.conf 中的 PITR 关键恢复参数示例
restore_command = 'aws s3 cp s3://goticket-wal-archive/%f %p'
recovery_target_time = '2026-06-01 09:59:59+08'
recovery_target_inclusive = false   # 不包含边界那一秒的误删事务
recovery_target_action = 'pause'    # 重放到目标时刻后暂停，只读核对无误后再提升为主库
```

## 动手验证：逻辑备份还原与业务守恒检查

下面用逻辑备份工具在本地独立演练库 `ticket_drill` 走一遍最小闭环，动手前先确认库名未被占用，并用 `time` 记录总耗时：

```sh 本地逻辑备份恢复演练与业务守恒检查
# 1. 导出自定义归档格式备份（内置压缩，支持 pg_restore 并发导入）
time pg_dump -Fc goticket -f ticket.dump

# 2. 创建干净的隔离演练库并并发恢复（遇错立刻退出）
createdb ticket_drill
time pg_restore --exit-on-error -j 4 -d ticket_drill ticket.dump

# 3. 业务核对：不只是看表存在，必须检查核心库存守恒不变量
psql ticket_drill -c "SELECT status, count(*) FROM orders GROUP BY status;"
psql ticket_drill -c "
SELECT e.id,
       e.total_stock = e.available_stock + count(o.id) AS stock_balanced
FROM events e
LEFT JOIN orders o ON o.event_id = e.id AND o.status <> 'CANCELLED'
GROUP BY e.id;"
```

演练计算真实 **RTO** 时，必须从“开始下载备份文件”一直计到“业务守恒核对通过、演练应用连接验证成功”为止。很多团队平时只测导出不测还原，真到事故才发现索引重建或跨区拉取备份就要 3 小时，远远超出承诺的 15 分钟 RTO。

## 独立练习

1. 如果凌晨 2 点完成了 `pg_basebackup` 全量备份，但没有配置 `archive_mode = on` 和连续 `archive_command` 归档，上午 10 点发生误删。只靠凌晨那份物理快照，能恢复到 09:59 吗？
2. 数据库成功恢复到 `09:59:59` 且库存守恒检查全为 `true`，为什么还不能立刻对外重新开放购票？

## 参考解答

1. 不能。没有连续 WAL 归档，就无法重放 02:00 到 09:59:59 之间长达 8 小时的增量交易，RPO 直接退化为 8 小时，且只能还原到凌晨 2 点的状态。
2. 除了库内守恒，还必须核对第三方支付渠道在 `09:59:59` 至停服止血窗口之间的成功扣款流水（避免出现“用户已付款但订单被时间点回滚抹除”的资金差错），同时确认演练恢复实例已关闭旧的定时任务/通知开关、新库序列（`SEQUENCE`）值正常且监控告警已接管，才能安全切入流量。

## 官方参考

- [PostgreSQL · 连续归档与时间点恢复 (PITR)](https://www.postgresql.org/docs/current/continuous-archiving.html)
- [PostgreSQL · 物理基础备份 pg_basebackup](https://www.postgresql.org/docs/current/app-pgbasebackup.html)
- [PostgreSQL · 逻辑备份 pg_dump 与恢复](https://www.postgresql.org/docs/current/backup-dump.html)
