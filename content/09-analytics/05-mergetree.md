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

假设一条明细还有收货信息、备注等数十列，报表只关心场次、时间和成交金额。按列组织后，查询可以跳过大部分无关列。同一列的数据类型一致，相邻数值或重复值也常能获得较好的压缩效果。反过来，若要按订单号频繁修改单条记录并立刻检查库存，仍应交给交易库。

## 打开列数据库终端

示例只在本机容器内执行查询，无需开放公网端口。等待服务初始化后进入客户端，后续 SQL 在该客户端内运行。练习后用 `docker stop gt-clickhouse` 暂停，再用 docker start 恢复。

```sh 本地 ClickHouse
docker run -d --name gt-clickhouse clickhouse/clickhouse-server
docker logs --tail 10 gt-clickhouse
docker exec -it gt-clickhouse clickhouse-client
```

进入终端后先执行 `SELECT version(), timezone();`，记录数据库版本和当前时区。表中时间显式声明为 UTC，和运营按本地日期查看的报表可能存在跨日差异。后续练习使用同一个数据库，若重连后找不到表，先用 `SELECT currentDatabase();` 确认位置。

## 用查询方式推导排序键

下面以先筛选场次再筛选时间为主。PARTITION BY 月份便于分区管理，ORDER BY 决定每个数据部件内部的排序，稀疏主索引帮助跳过无关粒度的数据。主键不保证行唯一。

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

查询某场 10 点到 11 点的销量时，先利用月份排除其他分区，再在各个数据部件内找到该场次对应的连续区间。排序键最后的 order_id 只在场次和时间相同时继续排序。用同一订单编号插入两行不会触发唯一冲突。

## 写入与后台合并

大量小批次写入会产生许多数据部件，后台合并可能跟不上。分批写入并观察 system.parts 中活跃部件数。若改用 ReplacingMergeTree，必须设计稳定的排序键和版本，后台合并没有即时去重保证。

一个新批次会生成一个或多个按键排序的数据部件。后台再把较小部件合成较大的部件。合并能减少文件与读取开销，普通 MergeTree 却不会借此识别两条相同记录是否代表重复出票。

## 官方参考

- [ClickHouse · MergeTree](https://clickhouse.com/docs/reference/engines/table-engines/mergetree-family/mergetree)
- [ClickHouse · 去重](https://clickhouse.com/docs/concepts/features/operations/insert/deduplication)
- [EXPLAIN](https://clickhouse.com/docs/reference/statements/explain)
- [ClickHouse · Docker 部署](https://clickhouse.com/docs/get-started/setup/self-managed/docker)
