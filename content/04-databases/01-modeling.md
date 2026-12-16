---
id: '2.1'
title: 数据建模与规范
summary: 掌握三范式与适度反范式、主键 ID 选型（自增 vs UUIDv7/雪花算法）、软删除、UTC 时间与审计字段设计。
---

## 一行订单该保存哪些事实

先区分“场次目前卖多少钱”和“买家成交时付了多少钱”。同一场次能产生多笔订单，用户也能买不同场次。把可独立变化的用户、场次分别建表，订单通过外键指向它们。这样改一次场次名称，不需要同步修改一万笔订单。

设计表时先确定一行所代表的事实。第一范式要求一个字段存一个符合定义的值，不把多个需单独查询的座位编号拼成字符串。第二范式要求非键属性依赖整个候选键。以场次和座号为联合键时，场次地址只取决于场次，不宜复制到每个座位。第三范式继续消除经由非键属性产生的传递依赖，例如订单可通过用户编号找到所属用户的当前邮箱。

## 比较自增 ID、UUID 和雪花算法

自增整型紧凑，序列可能有空洞。UUIDv4 分散写入位置，UUIDv7 带毫秒时间前缀，通常具有较好的局部性，但同一毫秒内不保证严格按生成顺序排序。雪花算法还需要管理节点标识和时钟回拨。小型单库先用自增主键。

选择前先问编号在哪里分配。单库写入时，数据库序列就能协调多个 API 实例。若各地区必须在离线时独立创建订单，合并数据时两个地区都可能出现本地编号 42。这时可以给地区和本地编号建立联合唯一键，也可以由各地自行生成 UUID。

## PostgreSQL 建表规范

下面是独立建模练习，请在单独的练习库运行。GoTicket 统一使用本模块实战中的建表脚本。按业务决定可空性、软删除及唯一约束，时间点使用 TIMESTAMPTZ，展示时再换成本地时间。

```sql 练习库 · orders.sql
CREATE TABLE orders (
    id              BIGINT PRIMARY KEY,                      -- 雪花算法 ID
    order_no        VARCHAR(32) NOT NULL,                    -- 业务订单号
    user_id         BIGINT NOT NULL,
    total_cents     BIGINT NOT NULL CHECK (total_cents >= 0),-- 金额（分）
    status          SMALLINT NOT NULL DEFAULT 0,             -- 0:待支付 1:已支付 2:已取消
    version         INT NOT NULL DEFAULT 1,                  -- 乐观锁版本号
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),      -- 存储时间点，按会话时区显示
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at      TIMESTAMPTZ NULL                         -- 软删除标记
);

-- 部分唯一索引（Partial Unique Index）：仅对未删除记录生效，允许归档后重用编号
CREATE UNIQUE INDEX uk_orders_order_no ON orders (order_no) WHERE deleted_at IS NULL;
CREATE INDEX idx_orders_user_created ON orders (user_id, created_at DESC);
```

若历史订单需要展示当时的票价，应保存成交金额和币种，这个事实不会随场次调价而改变。id 用于内部关联，order_no 用于业务查询和对账。先确定业务编号是否允许复用，再决定是否限定唯一索引的作用范围。涉及资金追溯的编号通常应保持全局唯一，即使订单已经归档。

## 容易忽略的细节

订单插入时，两个时间字段的默认值都会生效。稍后只更新 status，updated_at 并不会自行改变。可以在同一条 UPDATE 里写入更新时间并增加版本号，然后核对旧版本的请求还能否更新成功。若还要追溯每次状态改变的操作者和原因，单个更新时间无法代替历史记录。

## 官方参考

- [PostgreSQL · 覆盖索引](https://www.postgresql.org/docs/current/indexes-index-only-scans.html)
