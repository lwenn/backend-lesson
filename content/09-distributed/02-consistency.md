---
id: consistency
title: BASE 与最终一致性的收敛条件
summary: 展开 BASE 原则并对比四种一致性模型，通过时间线图与 SQL 示例明确最终一致性可观测、可收敛的工程边界。
---

## 展开 BASE 与常见一致性光谱

对于不需要每次写入都跨节点强同步的派生数据（如销售大盘、用户订单列表投影），工程上常采用 **BASE** 原则折中设计：

- **Basically Available（基本可用）**：允许部分边缘能力降级或延迟刷新（例如大盘落后几秒），保证核心交易继续可用。
- **Soft state（软状态）**：允许异步副本或投影在同步完成前短暂处于「尚未追平」的中间态。
- **Eventually consistent（最终一致）**：只要不再产生新写入并恢复通信，所有副本经过有限时间后必须收敛到完全一致的结果。

在强一致与最终一致之间，还有几种常用的会话级一致性保证：

| 一致性模型 | 核心承诺 | 票务系统中的典型示例 |
| --- | --- | --- |
| 线性一致（Strong / Linearizable） | 全局最新，写完立刻全节点可见 | 扣库存下单、支付状态核心交易库读写 |
| 读己之写（Read-Your-Writes） | 同一用户自己刚提交的修改，自己刷新必须立刻看见 | 用户下单后跳转订单详情页，路由回主库查询刚建好的订单 |
| 单调读（Monotonic Reads） | 同一用户连续多次读，不能出现「先看到新状态、刷新又倒退成旧状态」 | 用户绑定固定读副本或带最低版本号读取，避免跳回 `PENDING` |
| 最终一致（Eventual Consistency） | 异步同步最终追平，不承诺即时可见 | 运营销售报表、全站热门场次销量统计大盘 |

## 最终一致性必须具备的收敛路径

仅说「报表稍后会同步」不是合格的工程设计。健康的最终一致系统必须同时设计**正常异步路径**与**漏更修复路径**，配合[同一订单的事件顺序](#read/event-order)中的单调版本号来保证收敛：

```text 最终一致性的正常更新与漏更收敛路径
  交易主库 (v5) ──1. 事务发件箱 + MQ──▶ 报表投影库 (v3 → v5)   [正常异步路径：测量送达延迟 P99]
       │
       └── 2. 若某条消息永久丢失，投影一直卡在 v3
                └─▶ 定时对账巡检：比较主库与投影 version，触发缺口补拉 ──▶ 收敛至 v5
```

运维观测也要配齐两项指标：**已到达事件的同步延迟**（提交到投影可见的时间差）和**超时缺失对账率**（在交易库创建超过 60 秒却仍未在报表库出现的订单占比）。如果只监控第一项，永远没送达的订单根本不会触发延迟告警。

## 动手验证：完整快照的条件覆写

下面用 PostgreSQL 演练带版本号的完整快照覆写。当 `v5` 先到、`v4` 迟到、`v5` 重投时，只有 `sales_view.version < excluded.version` 才会真正执行更新：

```sql 完整快照条件更新示例
CREATE TEMP TABLE sales_view (
  event_id INT PRIMARY KEY,
  version  INT NOT NULL,
  cents    BIGINT NOT NULL
);

INSERT INTO sales_view VALUES (1, 3, 10000);

-- 1. 收到最新快照 v5=15000，条件 3 < 5 成立，更新成功
INSERT INTO sales_view VALUES (1, 5, 15000)
ON CONFLICT (event_id) DO UPDATE
SET version = excluded.version, cents = excluded.cents
WHERE sales_view.version < excluded.version
RETURNING *;

-- 2. 随后收到乱序旧快照 v4=12000，条件 5 < 4 不成立，返回 0 行
INSERT INTO sales_view VALUES (1, 4, 12000)
ON CONFLICT (event_id) DO UPDATE
SET version = excluded.version, cents = excluded.cents
WHERE sales_view.version < excluded.version
RETURNING *;
```

把第二条 `INSERT` 改成重投 `(1, 5, 15000)`，同样返回 0 行，实现安全幂等。如果出现相同 `version` 却带着不同金额的异常数据，应当记录告警并从主库回查真相，而不是静默忽略。

## 独立练习

如果版本 `5` 的事件因为人为误删队列而永远没有送到，单靠消费端去重表和版本过滤能自动恢复吗？如果业务约定「99% 的订单 60 秒内在大盘可见」，分母应该只统计已经收到事件的订单吗？

## 参考解答

不能。去重和版本号比较只能防止「旧版本覆写新版本」与「重复计算」，无法无中生有补回丢失的数据，必须配合周期性主从对账巡检或基于时间戳/ID 的增量补拉任务修复缺口。计算 60 秒可见率的分母必须取「所有在交易库已提交且经过完整 60 秒观察窗口的订单」，丢失和超时的订单都要计入失败，才能反映真实用户体验。

## 官方参考

- [Jepsen · 分布式一致性模型全览](https://jepsen.io/consistency)
- [PostgreSQL · INSERT ON CONFLICT 条件更新](https://www.postgresql.org/docs/current/sql-insert.html)
