---
id: delayed-tasks
title: 延时关单与后台任务去重
summary: 未支付订单 15 分钟后释放库存，延时任务重复到达怎么办？
---

## 任务是提醒，数据库决定结果

创建订单时记录 expires_at 和可靠任务意图。Worker 到期后重新检查数据库时间和支付状态。仅在条件迁移成功的事务中回补余票。调度失败还需定时扫描补偿。

## 动手验证

```sql
-- 扩展练习，订单新增 expires_at 和 UNPAID 状态
WITH expired AS (
 UPDATE orders SET status='CANCELLED'
 WHERE id=$1 AND status='UNPAID' AND expires_at<=now() RETURNING event_id
) UPDATE events e SET available_stock=available_stock+1
FROM expired x WHERE e.id=x.event_id;
```

## 独立练习

模拟支付先提交、任务先提交和任务重试三种顺序。怎样处理支付渠道晚到的成功通知？

## 参考解答

支付先完成时更新零行。关单成功后同一任务再次执行也更新零行。晚到支付必须按渠道单号对账并走退款或人工处置，不能直接把已释放库存的订单改回成功。

## 官方参考

- [github.com](https://github.com/hibiken/asynq)
