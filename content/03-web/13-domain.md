---
id: domain
title: 领域模型与状态迁移
summary: 订单取消和出票同时到达，谁能改变最终状态？
---

## 把业务约束放到状态迁移

待出票可以进入已出票或已取消，终态不接受相反操作。领域方法检查一次，仓储保存时再带上旧状态或版本，保证两个独立进程不能都成功。

## 动手验证

```sql
UPDATE orders SET status='ISSUED',updated_at=now()
WHERE id=$1 AND status='PENDING' RETURNING id;
```

## 独立练习

更新返回空集时怎样区分重复出票、已经取消和订单不存在？哪些情况下可以补发通知？

## 参考解答

重新查询权威状态并检查事件身份。重复命令返回原结果，已取消拒绝出票，订单缺失要定位上游。通知应来自与成功迁移共同提交的事件，不能每次查询到已出票就发送。

## 官方参考

- [go.dev](https://go.dev/doc/database/execute-transactions)
