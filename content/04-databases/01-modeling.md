---
id: '2.1'
title: 数据建模与规范
summary: 掌握三范式与适度反范式、主键 ID 选型（自增 vs UUIDv7/雪花算法）、软删除、UTC 时间与审计字段设计。
---

## 比较自增 ID、UUID 和雪花算法

自增整型紧凑，序列可能有空洞。UUIDv4 分散写入位置，UUIDv7 带毫秒时间前缀，通常具有较好的局部性，但同一毫秒内不保证严格按生成顺序排序。雪花算法还需要管理节点标识和时钟回拨。小型单库先用自增主键。

##  PostgreSQL 建表规范

下面是独立建模练习，请在单独的练习库运行。GoTicket 统一使用本模块实战中的建表脚本。按业务决定可空性、软删除及唯一约束，时间点使用 TIMESTAMPTZ，展示时再换成本地时间。

```sql 练习库 · orders.sql
CREATE TABLE orders (
    id              BIGINT PRIMARY KEY,                      -- 雪花算法 ID
    order_no        VARCHAR(32) NOT NULL,                    -- 业务订单号
    user_id         BIGINT NOT NULL,
    total_cents     BIGINT NOT NULL CHECK (total_cents >= 0),-- 金额（分）
    status          SMALLINT NOT NULL DEFAULT 0,             -- 0:待支付 1:已支付 2:已取消
    version         INT NOT NULL DEFAULT 1,                  -- 乐观锁版本号
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),      -- 强制 UTC
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at      TIMESTAMPTZ NULL                         -- 软删除标记
);

-- 部分唯一索引（Partial Unique Index）：仅对未删除记录生效，完美解决软删除与唯一约束冲突
CREATE UNIQUE INDEX uk_orders_order_no ON orders (order_no) WHERE deleted_at IS NULL;
CREATE INDEX idx_orders_user_created ON orders (user_id, created_at DESC);
```

## 容易忽略的细节

- **软删除与唯一索引冲突**：若用户注销（软删除）后用同一邮箱重新注册，普通唯一索引会报错。PostgreSQL 务必使用 `WHERE deleted_at IS NULL` 的部分唯一索引。
- 适度反范式：订单表中必须冗余快照当时的商品标题与单价，不能只存 `sku_id`，否则商品改价后历史订单金额会跟着变。

## 官方参考

- [PostgreSQL · 覆盖索引](https://www.postgresql.org/docs/current/indexes-index-only-scans.html)
