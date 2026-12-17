---
id: design-incident
title: 故障演练与复盘记录
summary: 用户报告“下单成功但一直没有票”，如何在十分钟内止血、定位根因并完成标准复盘？
---

## 十分钟排障决策树

面对“用户下单扣了库存或付了款，但客户端始终显示无票”的线上告警，切忌一上来就去重启全部 Pod 或盲目重发消息。按照**发现异常 → 止血降级 → 定位根因 → 对账修复**的决策树，先定边界、再查权威状态：

```text 十分钟排障决策树
[ 告警 / 客诉：下单成功但一直没收到票 ]
        |
        v
[ Step 1. 止血与范围定界 ] --(是否全站面积爆发?)--> 是: 暂停新版本灰度 / 限流降级保护 DB
        |
        v (取典型订单 ID=42 查询权威主库)
[ Step 2. 查 orders.status ]
   |--- 已是 ISSUED --------> 出票早已成功! 根因在 [推送网关 / WebSocket 断连 / 客户端未刷新]
   |                          -> 修复：让客户端重连补查 GET /orders/42，勿重走发票!
   |
   |--- 仍为 PENDING -------> 检查 [outbox_events]
          |--- published_at IS NULL ---> 卡在 Relay! 检查 Relay 租约、DB 锁或 MQ 发布确认
          |--- published_at NOT NULL --> 已入 MQ! 检查 RabbitMQ 积压、Worker 日志与死信队列
```

在每一步排查时都要先确认自己查的是**权威主库**还是可能存在延迟的只读副本。如果只有个别订单未收到结果且主库已是 `ISSUED`，绝对不能因为用户投诉就人工重跑一次出票逻辑。

## 核心排查 SQL 与时间线还原

故障现场优先运行下面三条排查 SQL，把单笔订单的证据链与全局积压面在几分钟内量化清楚：

```sql 故障定位核心排查 SQL
-- 1. 按全局状态统计分布，判断是否面积积压
SELECT status, count(*) AS cnt, min(created_at) AS oldest_at
FROM orders
GROUP BY status;

-- 2. 定位单笔订单从下单、发件箱到消费去重的完整状态链
SELECT o.id AS order_id, o.status, o.created_at,
       e.msg_id, e.published_at,
       p.consumer AS processed_by
FROM orders o
LEFT JOIN outbox_events e ON e.order_id = o.id
LEFT JOIN processed_events p ON p.msg_id = e.msg_id
WHERE o.id = 42;

-- 3. 统计尚未发布到 MQ 的滞留发件箱数量与最老消息年龄
SELECT count(*) AS unpublished_cnt,
       now() - min(created_at) AS max_lag
FROM outbox_events
WHERE published_at IS NULL;
```

对照日志还原一条精准时间线（例如 `12:00:01 order=42 PENDING` → `12:00:02 outbox=e42 published` → `12:00:03 processed=e42 ISSUED` → `12:00:04 notify=timeout`），就能把“下单到出票（2 秒）”与“出票到前端展示（超时 2 分钟）”两段耗时清晰拆开，分别指派到对应模块整改。

## 标准 Postmortem 复盘模板

故障恢复并不意味着结束，团队需要用**无指责复盘（Blameless Postmortem）**把一次事故转化为系统免疫力的提升。每次演练或线上故障后，按以下固定模板归档复盘文档：

```markdown Postmortem 复盘模板
# 事故复盘：YYYY-MM-DD <简短标题>

- **影响范围**：受影响时间窗口、受影响用户/订单数、SLO 错误预算消耗
- **关键时间线**：
  - T0 (发现)：告警或客诉触发时刻
  - T1 (止血)：降级/回退/限流生效时刻
  - T2 (恢复)：核心指标恢复且积压订单全部消化完毕时刻（MTTR = T2 - T0）
- **根因分析（5-Whys）**：区分直接触发因素与深层系统缺陷（为什么没被测试/监控拦住）
- **临时止血与最终修复**：本次做了什么恢复服务，手工补单或对账处理了多少笔
- **改进行动项（Action Items）**：每项必须明确 **具体措施 + 负责人 + 截止日期 + 验收方式**
```

## 独立练习

如果排查发现全站大量订单都停在 `PENDING`，且 `outbox_events` 中 `published_at IS NULL` 的积压数持续增长，该如何调整判断？请分别给出一条临时止血措施、根因核查点与长期改进行动项。

## 参考解答

这说明故障发生在**数据库到 RabbitMQ 的投递链路**（而非推送或消费者）。临时止血：在入口收紧非关键流量或限制新开场次并发，并检查是否可拉起备用 Relay 实例；根因核查：检查 Relay 进程健康、领取租约（`claimed_until`）是否死锁、以及 RabbitMQ 是否因磁盘/内存告警触发了发布流控（Broker Flow Control）；长期改进：为 `outbox_events` 未发布数量和最老滞留年龄配置分级告警与自动扩容/切换脚本。

## 官方参考

- [Google SRE · 无指责事后复盘文化](https://sre.google/sre-book/postmortem-culture/)
- [Google SRE · 应急响应与故障管理](https://sre.google/sre-book/managing-incidents/)
