---
id: migration
title: 兼容滚动发布的表结构迁移
summary: 订单新增币种，升级期间仍有旧实例在写订单。
---

## 滚动发布为什么必须拆成 Expand-Migrate-Contract

滚动发布（Rolling Update）期间，旧版本 V1 Pod 与新版本 V2 Pod 会同时连着同一个数据库运行几分钟甚至半小时。如果直接一刀切执行 `ALTER TABLE orders ADD COLUMN currency TEXT NOT NULL` 或直接删掉旧列，V1 插入时不带新列会立刻报错，或者回滚回 V1 时旧代码找不到已被删掉的列而崩溃。零停机改表必须拆成三阶段：

```text Expand-Migrate-Contract 三阶段新旧兼容矩阵
阶段               数据库表状态                 V1 实例行为              V2 实例行为
---------------------------------------------------------------------------------------
1. Expand (扩展)   新增可空列 currency          不感知新列，写 NULL      写入新列；读取时对 NULL 兜底 'CNY'
2. Migrate (迁移)  分批回填历史 NULL -> 'CNY'   (V1 必须已全部下线!)     只写入非空新列，读写全走新列
3. Contract(收缩)  无阻塞加 NOT NULL / 删旧列   --                       仅依赖新列与严格约束正常读写
```

每跨进下一阶段前，必须确认“V1 配扩展表”“V2 配扩展表”以及“V2 发布失败瞬间回滚回 V1”三种组合都经过验证——**回滚应用镜像时千万不要急着删刚加的新列**，保留可空兼容列既不影响 V1 运行，也方便保留现场排查并再次发布。

## PostgreSQL DDL 锁级别陷阱与避坑

初学者最常踩的坑，是以为一条 `ALTER TABLE` 或 `CREATE INDEX` 很快，结果上线瞬间把线上全部接口堵死。原因在于 PostgreSQL 的锁队列机制：**即使某条 DDL 本身只需 10ms，只要申请 `ACCESS EXCLUSIVE`（排他表锁）时前面刚好有个跑了 30 秒的报表 `SELECT`，DDL 就会卡在等待队列里，并且把排在它后面的所有正常 `SELECT`/`INSERT`/`UPDATE` 全部堵死！**

| DDL 操作 | 申请的锁级别 | 是否会重扫/重写整张表 | 对线上读写的阻塞影响 |
| --- | --- | --- | --- |
| `ADD COLUMN col TEXT DEFAULT 'CNY'`（PG 11+ 常量） | `ACCESS EXCLUSIVE`（瞬时） | 否（只改 `pg_attribute` 元数据） | 仅几毫秒元数据锁，但仍需配 `lock_timeout` 防排队 |
| `ADD COLUMN col UUID DEFAULT gen_random_uuid()` | `ACCESS EXCLUSIVE`（全程） | **是（易变函数触发全表重写）** | 千万级大表锁死全库读写数分钟甚至数十分钟 |
| 直接 `ALTER COLUMN ... SET NOT NULL` 或 `ADD UNIQUE` | `ACCESS EXCLUSIVE`（全程） | 是（全表扫描校验） | 校验期间彻底阻塞所有读写请求 |
| 常规 `CREATE INDEX idx ON orders(user_id)` | `SHARE` | 是（全表扫描建索引） | 允许并发 `SELECT`，但**阻塞所有写请求** |
| `CREATE INDEX CONCURRENTLY idx ON orders(user_id)` | `SHARE UPDATE EXCLUSIVE` | 是（两次扫描、耗时更长） | **允许并发读写**（注意不能放在事务块内执行） |
| `ADD CONSTRAINT ... NOT VALID` + `VALIDATE CONSTRAINT` | 第一步瞬时 `ACCESS EXCLUSIVE`，第二步 `SHARE UPDATE EXCLUSIVE` | 仅第二步在线扫描 | 第二步允许正常 `SELECT/INSERT/UPDATE/DELETE` |

> [!IMPORTANT]
> 执行任何线上 DDL 前，一律先设置短超时：`SET lock_timeout = '2s';`。拿不到锁就主动失败退出并由发布流水线重试，绝不排队拖垮全站。另外注意 **`CREATE INDEX CONCURRENTLY`** 如果在构建过程中遇到唯一键冲突或超时中断，会在系统表留下一枚状态为 **`INVALID`** 的废索引（只占写入成本不服务查询），重跑前必须先 `DROP INDEX CONCURRENTLY` 清理掉再重建。

## 三阶段 SQL 与 Go 兼容代码落地

下面以 `orders` 表新增 `currency` 字段为例，展示 Expand 阶段如何用兼容 SQL 与 Go 代码同时服务新旧数据：

```sql Expand 与 Migrate-Contract 关键迁移 SQL
-- [阶段 1: Expand] 扩展可空列（不阻断 V1 插入，且瞬时完成）
SET lock_timeout = '2s';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS currency TEXT;

-- [阶段 2: Migrate] 确认 V1 全部下线后，按主键区间分批幂等回填（每批独立短事务）
UPDATE orders
SET currency = 'CNY'
WHERE id BETWEEN 1 AND 2000 AND currency IS NULL;

-- [阶段 3: Contract] 确认再无 NULL 后，两步无阻塞加非空检查约束
SET lock_timeout = '2s';
ALTER TABLE orders ADD CONSTRAINT chk_orders_currency_not_null
    CHECK (currency IS NOT NULL) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT chk_orders_currency_not_null;
```

在 Expand 与滚动发布窗口期间，V2 版本的 Go 读取逻辑必须兼容历史旧行或 V1 刚写入的 `NULL` 值（推荐在 SQL 查询层 `COALESCE` 与结构体层双重兜底）：

```go internal/repo/order_migration.go
// V2 兼容写入：明确写入 currency；V1 此时仍只写旧字段，currency 会落为 NULL
const insertOrderV2 = `
INSERT INTO orders (user_id, event_id, amount_cents, currency)
VALUES ($1, $2, $3, $4)
RETURNING id`

// V2 兼容读取：在 Expand/Migrate 期间使用 COALESCE 兜底历史 NULL，避免 Scan 到 string 报错
const getOrderV2 = `
SELECT id, user_id, amount_cents, COALESCE(currency, 'CNY') AS currency
FROM orders
WHERE id = $1`
```

当需要修改列类型或重命名旧列（例如把 `amount` 改为 `amount_cents`）时，同样不要直接 `RENAME COLUMN`：先加新列 `amount_cents`，V2 写入时双写两列、读取时 `COALESCE(amount_cents, amount)`，等 V1 彻底下线并回填历史数据后，最后一步才删除旧列。如果最后确实想把 PG 的 `NOT NULL` 列属性正式打上，在 PG 12+ 上有了有效的 `CHECK (currency IS NOT NULL)` 约束后，执行 `SET NOT NULL` 会直接复用该校验结果而无需全表重扫！

## 双版本混合部署检查表

每次拆分数据库变更与代码发布 PR 时，按下面五项逐一打钩：

- **向后兼容**：新增的列允许为 `NULL` 或拥有常量 `DEFAULT`（PG 11+），不会打断仍在跑的 V1 `INSERT`；
- **向前兜底**：V2 读取数据能容忍 `NULL`（用 `COALESCE` 或 `sql.NullString`），不会因扫到 V1 写入的旧行而 `panic` 或反序列化失败；
- **回滚安全**：只靠回滚应用代码就能恢复旧版功能，无需回滚数据库（禁止在同一发布批次既改表结构又删旧列）；
- **锁与索引控制**：已显式设置 `lock_timeout`，索引创建使用 `CONCURRENTLY` 且独立于事务块外执行；
- **批处理限流**：大表历史回填按主键游标分批执行并带有休眠间隔（防止 WAL 暴涨拖慢主从复制）。

## 独立练习

1. 为什么不能在部署 V2 新程序**之前**，先一次性跑完历史数据回填并加上 `NOT NULL` 约束？
2. 某开发同学在 5000 万行的 `orders` 表上执行 `ALTER TABLE orders ADD COLUMN channel TEXT NOT NULL DEFAULT 'web';`（PG 15）和 `CREATE INDEX idx_orders_channel ON orders(channel);`，哪一条会长时间阻塞线上写流量？为什么？

## 参考解答

1. 回填结束到 V2 全部 Pod 替换完成的窗口期里，仍在运行的 V1 实例还会源源不断插入 `currency IS NULL` 的新订单。如果提前加上了 `NOT NULL`，V1 会直接报错下单失败；如果只跑了回填没加约束，V1 又会制造新的 `NULL` 脏数据。必须等 V2 全部上线且确认再无 V1 写入后，再做最后一轮扫尾回填，最后才加约束。
2. 第一条在 PostgreSQL 15 中不会阻塞（常量默认值只修改元数据）；**真正危险的是第二条常规 `CREATE INDEX`**——它会申请 `SHARE` 锁，在扫描 5000 万行建索引的几分钟里彻底阻塞所有对 `orders` 表的 `INSERT`/`UPDATE`/`DELETE` 写请求，导致全站下单卡死。必须改为 `CREATE INDEX CONCURRENTLY`。

## 官方参考

- [PostgreSQL · ALTER TABLE 与在线约束校验](https://www.postgresql.org/docs/current/ddl-alter.html)
- [PostgreSQL · 显式锁与 DDL 锁冲突](https://www.postgresql.org/docs/current/explicit-locking.html)
- [PostgreSQL · 并发创建索引 CONCURRENTLY](https://www.postgresql.org/docs/current/sql-createindex.html#SQL-CREATEINDEX-CONCURRENTLY)
