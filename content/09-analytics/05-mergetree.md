---
id: ch
title: ClickHouse 列式存储与 MergeTree
summary: 用户打开订单页需要一条记录，运营同学要看过去一个月每个场次的销量。这两类查询适合怎样的存储？
extra: true
---

## 先区分交易与分析

交易库负责库存和订单的权威状态。分析库按列读取，聚合少数列时可以减少读取与解压量。用批量导入或事件流构建事件表，保留可追溯的事件 ID 与时间，不用查询看板做扣库存判断。

| 访问模式 | 关键问题 | 本项目的选择 |
| --- | --- | --- |
| OLTP 单条下单 | 并发更新与唯一约束 | PostgreSQL 或 MySQL |
| 热点读 | 低延迟与过期一致性 | Redis 缓存场次详情 |
| OLAP 多维统计 | 扫描字节数与聚合成本 | ClickHouse 统计出票事件 |

假设一张明细表还有收货信息、备注、风控字段等数十列，但运营报表只关心场次、时间和成交金额。行存与列存的磁盘布局差异决定了两者在统计查询上的悬殊代价：

```text 行存 vs MergeTree 列存目录布局
行存（如 PostgreSQL Heap Page）         ClickHouse MergeTree（单个 Data Part 目录）
┌──────────────────────────────┐        ├── primary.idx      # 稀疏主索引（每 8192 行记 1 个边界键）
│ row1: id, user, ts, amt, ... │        ├── event_id.bin     # 仅存 event_id 列（同类型高压缩）
│ row2: id, user, ts, amt, ... │        ├── event_id.mrk2    # 标记文件：第 k 个粒度 -> .bin 偏移量
│ row3: id, user, ts, amt, ... │        ├── amount_cents.bin # 仅存金额列
└──────────────────────────────┘        └── amount_cents.mrk2
  聚合 sum(amt) 也要读整行所有列          聚合 sum(amt) 只读 event_id 与 amount_cents 两列
```

同一个数据部件（Data Part）中，每一列独立保存成 `.bin` 压缩数据文件，并配有一份 `.mrk2`（或 `.mrk`）标记文件把稀疏主索引 `primary.idx` 定位到的粒度编号映射成 `.bin` 文件里的块偏移量。同一列类型完全相同，相邻重复值或单调时间往往能压到极小体积。

## 打开列数据库终端

下面命令固定使用 `clickhouse/clickhouse-server:24.8` 镜像，仅在容器内部运行客户端，不向公网暴露端口。练习后用 `docker stop gt-clickhouse` 暂停，再用 `docker start gt-clickhouse` 恢复。

```sh 本地 ClickHouse 24.8
docker run -d --name gt-clickhouse --ulimit nofile=262144:262144 \
  clickhouse/clickhouse-server:24.8
docker logs --tail 10 gt-clickhouse
docker exec -it gt-clickhouse clickhouse-client
```

进入终端后先执行 `SELECT version(), timezone();`，核对版本号为 `24.8.x` 并记录默认时区。表中时间显式声明为 `UTC`，和运营按本地日期查看的报表可能存在跨日差异。后续练习使用同一个数据库，重连后可用 `SELECT currentDatabase();` 确认当前库位置。

## 用查询方式推导排序键

下面建表按先筛选场次再筛选时间为主。`PARTITION BY` 按月切分物理目录便于整月清理，`ORDER BY` 决定每个数据部件内部的行顺序与稀疏主索引前缀。**注意：MergeTree 的排序键与主键都不保证行唯一**。

```sql ClickHouse · ticket_facts.sql
CREATE TABLE ticket_facts (
  msg_id String,
  order_id UInt64,
  event_id UInt64,
  ts DateTime('UTC'),
  kind LowCardinality(String),
  amount_cents UInt32
) ENGINE = MergeTree
PARTITION BY toYYYYMM(ts)
ORDER BY (event_id, ts, order_id);
```

查询某场 10 点到 11 点的销量时，先利用月份排除其他分区，再在各个数据部件内通过 `primary.idx` 找到该场次对应的连续区间。排序键最后的 `order_id` 只在场次和时间相同时继续排列。用同一 `msg_id` 或 `order_id` 写入两行，数据库都会照单全收，不会像 PostgreSQL 那样报唯一冲突。

## 后台合并、ReplacingMergeTree 与 FINAL

每次批量写入都会生成独立的数据部件（Data Part），后台线程随后在同一个分区内把小部件归并成大部件，减少文件数量和读取开销。可以执行 `SELECT partition, count(), sum(rows) FROM system.parts WHERE table = 'ticket_facts' AND active GROUP BY partition;` 观察活跃部件数。

有人看到 `ReplacingMergeTree(ver)` 后会误以为它像关系型数据库的主键一样能实时防止重复，其实并非如此：

- `ReplacingMergeTree` 只在**后台异步合并同一个分区的多个部件时**，才会对相同排序键保留最后一行（或版本列 `ver` 最大的一行）；合并尚未发生前，不同部件里相同的键仍会同时存在。
- 若必须在查询期立刻得到合并后的去重结果，可以在查询末尾加上 `FINAL` 关键字（如 `SELECT ... FROM orders_dedup FINAL`）。但 `FINAL` 会在查询执行时把尚未合并的部件在内存中按排序键归并去重，带来显著的 CPU 与内存开销；对低频对账报表可配合分区分片使用，高频高并发报表则更常用 `argMax(..., version) GROUP BY 业务主键` 显式聚合。

## 官方参考

- [ClickHouse · MergeTree 表引擎](https://clickhouse.com/docs/reference/engines/table-engines/mergetree-family/mergetree)
- [ClickHouse · ReplacingMergeTree 与 FINAL](https://clickhouse.com/docs/engines/table-engines/mergetree-family/replacingmergetree)
- [ClickHouse · EXPLAIN 执行计划](https://clickhouse.com/docs/reference/statements/explain)
- [ClickHouse · Docker 本地部署](https://clickhouse.com/docs/get-started/setup/self-managed/docker)
