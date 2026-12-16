---
id: design-worker
title: 验证重复投递只产生一次出票
summary: 把“不会重复出票”变成一次可重放的故障实验。
---

## 选择最不利的中断点

在数据库成功提交之后、向 broker 确认之前暂停测试 Worker。记录事件 ID、订单状态和已处理表。终止该本地测试进程并重新启动，等待同一事件再次投递。

消息代理只知道自己有没有收到确认，无法直接读取交易库的提交结果。若服务先确认消息再写数据库，提交失败后可能没有下一次投递。选择先提交再确认，可以把丢任务的风险转化成处理重复消息的要求。实验要证明第二次执行不会产生第二份有效凭据。

## 动手验证

```sql
SELECT consumer,msg_id,count(*) FROM processed_events GROUP BY consumer,msg_id HAVING count(*)>1;
SELECT o.id,o.status,e.msg_id,p.msg_id AS processed FROM orders o
JOIN outbox_events e ON e.order_id=o.id
LEFT JOIN processed_events p ON p.msg_id=e.msg_id AND p.consumer='issuer'
WHERE o.id=42;
```

把 42 替换成真实练习订单号。第一条 SQL 检查去重表中是否有重复行，已有主键时本来就应为空。第二条确认订单、发件箱和消费记录可以对应。还要单独保存两次投递日志、状态变更的影响行数和最终出票凭据数，才能证明重投实际发生过且业务只生效一次。

## 独立练习

若出票还需调用独立供应商，去重表中只有一行是否足以证明供应商只执行一次？

## 参考解答

不足。本地事务不能原子包含外部调用。给供应商传递稳定业务键，保留其受理编号；对未知结果主动查询并对账。若无幂等和查询能力，无法单凭本地表承诺外部恰好一次。

## 官方参考

- [sre.google](https://sre.google/workbook/table-of-contents/)
