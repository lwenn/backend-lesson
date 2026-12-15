---
id: consistency
title: BASE 与最终一致性的收敛条件
summary: 订单已出票，统计大盘落后两分钟，算不算一致性故障？
---

## 规定允许的中间状态

BASE 强调基本可用、软状态和最终收敛。收敛要求更新最终能送达，重复和乱序有确定处理规则，并且遗漏可被核对发现。仅承诺稍后更新无法指导运维。

## 案例推演

交易表订单 42 的版本为 5，报表为 3。依次收到版本 5、4、5 的完整快照。手算每次写入后的报表版本，并给消息延迟和遗漏分别设置观测指标。

## 完整快照与增量不能混用同一策略

版本 3 的销售额是 100 元。若收到完整快照 v5=150、v4=120、v5=150，只有第一条需要写入。若收到的是增量 v5=+30、v4=+20、v5=+30，简单跳过旧版本会把结果停在 130 元。增量需要按事件标识去重，按业务要求检查版本缺口、暂存并补取遗漏事件。

```sql 完整快照示例
CREATE TEMP TABLE sales_view(event_id int PRIMARY KEY, version int, cents bigint);
INSERT INTO sales_view VALUES(1,3,10000);
INSERT INTO sales_view VALUES(1,5,15000)
ON CONFLICT (event_id) DO UPDATE
SET version=excluded.version, cents=excluded.cents
WHERE sales_view.version < excluded.version
RETURNING *;
```

将第二条 INSERT 的输入依次换成 (1,4,12000) 和 (1,5,15000)，两次都应返回零行。若相同版本对应不同金额，应记录冲突并回查来源。

## 独立练习

如果版本 5 永远没送到，单靠去重能恢复吗？业务规定 99% 订单 60 秒内可见，如何定义分母？

## 参考解答

去重只能限制重复。周期性比较交易版本与投影版本并重发缺口。分母取已经经过完整观察窗口的应展示事件，超时和缺失都计失败，避免只统计送达事件。

## 官方参考

- [sre.google](https://sre.google/sre-book/table-of-contents/)
