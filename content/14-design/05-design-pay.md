---
id: design-pay
title: 支付回调、重复通知与对账
summary: 支付方重发成功通知，订单状态已经改变，怎样避免重复入账？
---

## 把资金流水与业务状态分开

验证通知来源、商户、金额和币种。用渠道交易号唯一登记流水，条件更新订单并写入后续事件，同一事务落盘后再答复。浏览器跳转结果不能替代渠道确认。

## 案例推演

构造三份本地模拟通知：交易 p1 对应订单 42、金额 9900；完全相同的重放；同一 p1 却带金额 990。最后一份既不能再次入账，也不能按普通重复忽略。

## 实验：把差异变成待处理清单

本地测试数据用最小货币单位记录，假设来自同一渠道、同一币种、同一结算周期。两侧先按交易号去重，保留冲突原文以供核查，再做全外连接。下例只对金额，正式对账还应比较交易状态、退款和手续费。

```sql
WITH channel(txid,cents) AS (VALUES ('p1',9900),('p2',9900),('p4',100)),
ledger(txid,cents) AS (VALUES ('p1',9900),('p3',9900),('p4',10))
SELECT txid, c.cents AS paid, l.cents AS booked,
  CASE WHEN c.txid IS NULL THEN 'local_only'
       WHEN l.txid IS NULL THEN 'channel_only'
       ELSE 'amount_mismatch' END AS reason
FROM channel c FULL JOIN ledger l USING(txid)
WHERE c.cents IS DISTINCT FROM l.cents
ORDER BY txid;
```

p2 与 p3 的金额互相抵消，因此只核对总额会漏掉两条差异。遇到单边记录先核对渠道时区和结算截止点，跨日入账应等到约定结算时间再判定。

## 独立练习

在订单已取消、通知真实有效时，如何保证钱款不被遗漏？给出日终核对的两侧数据。

## 参考解答

建立待处理差异记录，绑定退款请求号与渠道回执，不直接恢复已释放的库存。按渠道对账单与本地资金流水做双向匹配，分别列出单边记录、金额差异和状态差异。

## 验收清单

- [ ] 从模拟账单找出两笔单边记录和一笔金额差异。 <!-- id:design-pay-1 -->
- [ ] 给出重复回调与已取消订单收款的处理记录。 <!-- id:design-pay-2 -->

## 官方参考

- [sre.google](https://sre.google/workbook/table-of-contents/)
