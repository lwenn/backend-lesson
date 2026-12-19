---
id: design-scope
title: 确定交易边界与验收目标
summary: 开票前一天，用标准四步法写出系统必须守住的承诺、不变量与核对口径。
---

## 系统设计四步开题法

面对“设计一个高并发抢票系统”的架构问题，先不要急着画微服务或选型组件，而是按照标准**系统设计四步开题法**把边界和验收标准钉死：

| 步骤 | 核心问题 | GoTicket 本轮设计基线 |
| --- | --- | --- |
| 1. 功能边界 | 哪些流程在核心链路？哪些先排除？ | **主线单票模型**：每单固定 1 张票、单一热门场次、下单即占库存、暂不支持取消；登录/搜索/支付渠道作为可替换外围依赖 |
| 2. 非功能指标 | 承受多大流量？响应与可用性目标？ | 10 秒 10 万买家冲峰（首秒 5 万），下单接口 P99 < 150ms，核心交易可用性 ≥ 99.95% |
| 3. 数据不变量（Safety） | 什么绝对不能错？ | 库存永不为负；`余票 + 有效订单 = 总库存`；同用户同幂等键最多 1 单；每单最多出票 1 次 |
| 4. 活性目标（Liveness） | 只有“不超卖”够吗？ | 只要仍有余票，合法新请求必须在有限时间内推进成交（禁止把全部请求简单返回 409 或死锁阻塞） |

在阅读后续章节时，注意区分主线与独立扩展场景：第 01–03、06–10 课围绕**主线单票模型**（1 笔订单占 1 张票，便于直接用订单行数核对守恒）展开；第 04 课[从无座库存扩展到选座](#read/design-seat)把“数量扣减”扩展为具体座位的互斥预留与超时释放，第 05 课[支付回调、重复通知与对账](#read/design-pay)则引入外部支付渠道与两账分离。若在实际项目中叠加“一单多张 + 退款释放”，核对口径必须同步改为按购票明细数量与资源状态求和。

## 案例推演与完整核对 SQL

建立初始快照：总库存 `total_stock = 10`、可售 `remaining = 10`、已占 `0`。定义 `PENDING` 表示已占票待出票，`ISSUED` 表示已出票，两者在统计时均占用库存。若某轮结束时有 8 笔 `ISSUED`、1 笔 `PENDING`、1 张余票，合计虽等于 10（账面守恒），但如果那 1 笔 `PENDING` 已经卡住半小时、或最后 1 张余票被反复报错导致无人买到，系统依然属于验收失败。

因此，验收检查必须由三条独立 SQL 共同组成：**库存守恒检查**、**幂等重复键检查**与**超时滞留订单检查**：

```sql 交易不变量与活性核对 SQL
-- 1. 库存守恒检查（期望返回 0 行异常；occupied + remaining 必须等于 total_stock）
SELECT e.id AS event_id, e.total_stock, e.remaining,
       count(o.id) FILTER (WHERE o.status IN ('PENDING', 'ISSUED')) AS occupied
FROM events e
LEFT JOIN orders o ON o.event_id = e.id
GROUP BY e.id, e.total_stock, e.remaining
HAVING e.remaining < 0
    OR e.remaining + count(o.id) FILTER (WHERE o.status IN ('PENDING', 'ISSUED')) <> e.total_stock;

-- 2. 幂等唯一性检查（即使总数守恒，同一用户同一幂等键也绝对不能生成两单）
SELECT user_id, idempotency_key, count(*) AS dup_count
FROM orders
GROUP BY user_id, idempotency_key
HAVING count(*) > 1;

-- 3. 活性与滞留检查（找出超过 5 分钟仍停在 PENDING 未出票的卡死订单）
SELECT id, user_id, created_at
FROM orders
WHERE status = 'PENDING' AND created_at < now() - interval '5 minutes'
ORDER BY created_at;
```

## 独立练习

请构造一组“能够通过库存守恒检查，却违反业务正确性或活性目标”的异常状态，并说明上面三条 SQL 中哪一条能立刻将其拦截。

## 参考解答

示例一：总库存 10 张，用户 7 用同一幂等键 `k7` 重试下单产生了 2 笔订单，库存相应扣减了 2 张（余票 8 张）。`8 + 2 = 10` 表面满足守恒，但第 2 条幂等唯一性检查 `GROUP BY user_id, idempotency_key HAVING count(*) > 1` 会立即报警拦截。示例二：有 1 笔 `PENDING` 订单因 Relay 故障长达 20 分钟未出票，第 3 条滞留检查会将其暴露出来。

## 官方参考

- [Google SRE · 服务等级目标（SLO）定义](https://sre.google/sre-book/service-level-objectives/)
- [PostgreSQL · 事务隔离与多版本并发控制](https://www.postgresql.org/docs/current/mvcc.html)
