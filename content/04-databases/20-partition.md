---
id: partition
title: 分区、分片与全局约束
summary: 流水表按时间增长，如何清理过期数据又不破坏订单幂等性？
---

## 分区 vs 分片：先把边界理清

随着订单与流水表膨胀到上亿行，单表维护和清理历史数据（`DELETE` 会产生大量死元组和 VACUUM 压力）会变得极其痛苦。此时需要先把**单库表分区（Partitioning）**和**多库水平分片（Sharding）**区分开：

| 维度 | 单库声明式分区（Partitioning） | 多库水平分片（Sharding） |
| --- | --- | --- |
| 管理节点 | 仍在同一个 PostgreSQL 实例中 | 数据打散到多个独立数据库实例 |
| 事务与跨区查询 | 天然支持 ACID 事务；查询带分区键自动裁剪 | 跨分片无原生分布式事务，路由与聚合复杂 |
| 核心收益 | 快速整月 `DROP TABLE` / `DETACH` 清理冷数据、缩小热索引 | 突破单机磁盘、内存与写入 CPU 天花板 |

PostgreSQL 的范围分区（Range Partition）按月拆表时，只要查询谓词里包含分区键（如 `created_at`），规划器就能跳过无关月份：

```text 按月范围分区裁剪与跨月幂等登记表结构
查询: WHERE created_at >= '2026-06-01' AND id = 99
  └──▶ 分区父表 orders (PARTITION BY RANGE (created_at))
         ├── orders_2026_05  [跳过裁剪!]
         ├── orders_2026_06  [仅扫描此分区的本地索引]
         └── orders_2026_07  [跳过裁剪!]

问题: PostgreSQL 要求分区表的 UNIQUE 约束必须包含分区键 created_at!
  ──▶ 5 月 31 日 23:59:59 写入的幂等键，6 月 01 日 00:00:01 重试会落入不同分区！
  ──▶ 解决方案: 同库增设独立幂等登记表 idempotency_registry(user_id, idempotency_key, order_id, order_month)
```

## 案例推演：如何守住跨月全局唯一约束

在 PostgreSQL 声明式分区表上建立 `PRIMARY KEY` 或 `UNIQUE` 约束，硬性规定必须包含分区键 `created_at`——因为数据库只为每个子分区维护独立的本地索引，它无法跨分区高效查重。

这会带来一个边界 Bug：用户在 `5 月 31 日 23:59:59` 发起下单，网络超时后客户端在 `6 月 01 日 00:00:01` 带同一 `idempotency_key` 重试。如果唯一键被迫写成 `(user_id, idempotency_key, created_at)`，两条记录会各自通过 `orders_2026_05` 和 `orders_2026_06` 的校验，从而重复扣款出票！

解法是在**同一个数据库实例**内，单独建一张不分区的轻量幂等登记表（定期清理过期窗口，如只保留最近 7 天）：

```sql 分区表配合独立幂等登记表（自包含 DDL 演示）
-- 1. 按月分区的订单主表（必须把 created_at 纳入联合主键）
CREATE TABLE orders_part (
    id         BIGINT NOT NULL,
    user_id    BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE TABLE orders_part_2026_05 PARTITION OF orders_part
    FOR VALUES FROM ('2026-05-01') TO ('2026-06-01');
CREATE TABLE orders_part_2026_06 PARTITION OF orders_part
    FOR VALUES FROM ('2026-06-01') TO ('2026-07-01');

-- 2. 全局幂等登记表（单表唯一索引，与写订单在同一事务中提交）
CREATE TABLE order_idempotency (
    user_id         BIGINT NOT NULL,
    idempotency_key VARCHAR(64) NOT NULL,
    order_id        BIGINT NOT NULL,
    order_month     DATE NOT NULL,
    PRIMARY KEY (user_id, idempotency_key)
);
```

下单事务先向 `order_idempotency` 插入记录，成功后再写入 `orders_part`；若遇到主键冲突，则直接根据登记表里记下的 `(order_id, order_month)` 精准命中目标分区查回原订单，既享受了分区剪枝和秒级按月归档，又严密守住了跨月防重。

## 独立练习

1. 如果业务继续做大，决定按 `user_id` 哈希水平分片到 8 个独立的 PostgreSQL 实例，那么原本按 `user_id` 分片下的“同一场次全局限量 10 张票”会遇到什么新难题？
2. 归档清理半年前的 `orders_part_2025_12` 分区时，为什么推荐 `DETACH PARTITION ... CONCURRENTLY` 而不是直接执行 `DELETE`？

## 参考解答

1. 按 `user_id` 分片后，买同一场演出 `event_id = 1` 的用户分布到了 8 台不同数据库上，任何单库都看不到全站总剩余库存，无法靠本地事务锁住同一行库存。必须把库存权威拆到按 `event_id` 路由的独立库，或者为每个分片预先切分有总量上限的配额桶。
2. `DELETE` 几千万行会产生巨量 WAL 和死元组，严重拖慢当前业务；而 `DETACH PARTITION CONCURRENTLY` 可以无重锁地把旧月份子表从父表摘除，确认备份归档无误后再直接 `DROP TABLE` 秒级释放磁盘空间。

## 官方参考

- [PostgreSQL · 声明式表分区与约束规则](https://www.postgresql.org/docs/current/ddl-partitioning.html)
- [PostgreSQL · ALTER TABLE 分区挂载与摘除](https://www.postgresql.org/docs/current/sql-altertable.html)
