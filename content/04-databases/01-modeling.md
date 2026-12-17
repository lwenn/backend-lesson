---
id: '2.1'
title: 数据建模与规范
summary: 掌握三范式与适度反范式、主键 ID 选型（自增 vs UUIDv7/雪花算法）、软删除、UTC 时间与审计字段设计。
---

## 从一张坏表出发：为什么需要范式

假设一开始把下单需要的信息全塞进一张大表 `bad_orders(order_id, user_id, user_email, event_id, event_title, event_price, seat_nos, total_cents)`，很快会遇到三类麻烦：同一场次改名要更新一万行、座位号拼成 `'A1,A2'` 无法用索引防重、用户换邮箱后旧订单还留着过时邮箱。关系型数据建模先弄清“一行代表什么独立事实”，再通过范式消除冗余更新异常。

```text 从一张坏表拆分为三范式核心表
坏表 bad_orders (混合用户、场次、多个座位)
  ├─ 违反 1NF: seat_nos = 'A1,A2' 非原子值 ──▶ 拆出 order_items(order_id, seat_no)
  ├─ 违反 2NF: event_title 只依赖 event_id  ──▶ 拆出 events(id, title, price_cents)
  └─ 违反 3NF: user_email 经 user_id 传递依赖 ──▶ 拆出 users(id, email)
```

三层约束各自解决一个具体问题，而实际业务还需要在合适的地方保留冗余快照：

- **第一范式（1NF）**：列不可再分，禁止把 `'A1,A2'` 多个座位号拼成一个字符串，应拆成明细表每行一个座位。
- **第二范式（2NF）**：消除非主属性对联合候选键的部分依赖。例如以 `(event_id, seat_no)` 为联合键时，场次标题只取决于 `event_id`，应独立到 `events` 表。
- **第三范式（3NF）**：消除经由非键列的传递依赖。`orders` 只需存 `user_id` 外键，用户当前邮箱保存在 `users` 表。
- **适度反范式（成交事实快照）**：`events.price_cents` 代表“场次目前卖多少钱”，而订单里的 `total_cents` 与 `currency` 代表“买家成交当时付了多少钱”。场次调价不应改动历史账单，因此订单必须冗余保存成交价快照。

## 主键 ID 选型：自增整型、UUID 与雪花算法

选择主键前，先问清楚 ID 在哪里生成、是否跨库合并、是否需要按生成时间顺序写入 B+ 树索引。

| 方案 | 存储空间 | 索引局部性 | 分布式生成 | 主要代价与适用场景 |
| --- | --- | --- | --- | --- |
| 自增 `BIGSERIAL` | 8 字节 | 极佳（严格递增追加） | 依赖单库序列 | 易暴露业务总量，适合单库架构起步 |
| `UUIDv4`（随机） | 16 字节 | 极差（完全随机写） | 无需协调 | 易引发 B+ 树页分裂与缓存抖动，不推荐作高写入主键 |
| `UUIDv7`（时间戳+随机） | 16 字节 | 良好（毫秒级递增） | 无需协调 | 同毫秒内不保证严格有序，适合跨端/多库统一 ID |
| 雪花算法（Snowflake） | 8 字节 | 良好（毫秒级递增） | 依赖节点号 | 需管理 `worker_id` 分配与时钟回拨处理 |

小型单库业务优先使用数据库自增主键，配合对外展示的独立业务单号 `order_no` 隐藏内部序列；若多区域或客户端需要离线预生成订单号，再选用 `UUIDv7` 或雪花算法。

## PostgreSQL 建表规范与动手验证

下面在独立的 PostgreSQL 练习库执行建表脚本（使用 `CREATE TEMP TABLE` 或专门的练习库，避免与后续[抢票实战](#read/2.5)的表混淆）。设计时将内部关联用的 `id` 与外部对账用的 `order_no` 分离，所有时间点统一用 `TIMESTAMPTZ` 存储 UTC 时刻。

```sql 练习库 · orders.sql
CREATE TABLE orders (
    id              BIGINT PRIMARY KEY,                      -- 雪花算法 ID
    order_no        VARCHAR(32) NOT NULL,                    -- 对外业务订单号
    user_id         BIGINT NOT NULL,
    total_cents     BIGINT NOT NULL CHECK (total_cents >= 0),-- 金额（分），非负约束
    currency        CHAR(3) NOT NULL DEFAULT 'CNY',          -- 成交币种快照
    status          SMALLINT NOT NULL DEFAULT 0,             -- 0:待支付 1:已支付 2:已取消
    version         INT NOT NULL DEFAULT 1,                  -- 乐观锁版本号
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),      -- 存储时间点，展示时转本地时区
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at      TIMESTAMPTZ NULL                         -- 软删除标记
);

-- 部分唯一索引（Partial Unique Index）：仅对未删除记录生效，允许归档后重用编号
CREATE UNIQUE INDEX uk_orders_order_no ON orders (order_no) WHERE deleted_at IS NULL;
CREATE INDEX idx_orders_user_created ON orders (user_id, created_at DESC);
```

金额用最小货币单位整数 `BIGINT`（分）而不是浮点数，避免 `0.1 + 0.2` 精度丢失。`uk_orders_order_no` 带 `WHERE deleted_at IS NULL` 条件后，只有活跃订单占用唯一槽位；但涉及财务对账的流水号通常不应复用，应直接建全表唯一索引。

## 容易忽略的细节与练习

插入行时 `created_at` 与 `updated_at` 的 `DEFAULT NOW()` 都会生效，但之后只执行 `UPDATE orders SET status = 1` 时，`updated_at` 不会自动刷新。生产更新应在 SQL 中显式写入 `updated_at = NOW(), version = version + 1`；若还需要追溯“谁在什么时候把订单从待支付改成了已取消”，单个时间戳字段远远不够，必须配合独立的订单状态变更流水表。

作为练习：尝试思考如果允许用户软删除同一张订单两次，对 `(order_no, deleted_at)` 建普通唯一索引会发生什么？答案是 PostgreSQL 中多个 `NULL` 互不相等（除非使用 PG 15+ `NULLS NOT DISTINCT`），未删除记录会失去唯一保护，因此要用 `WHERE deleted_at IS NULL` 部分唯一索引。

## 官方参考

- [PostgreSQL · 建表与基础 DDL](https://www.postgresql.org/docs/current/ddl-basics.html)
- [PostgreSQL · 表约束定义](https://www.postgresql.org/docs/current/ddl-constraints.html)
- [PostgreSQL · 日期与时间类型](https://www.postgresql.org/docs/current/datatype-datetime.html)
