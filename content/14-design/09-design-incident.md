---
id: design-incident
title: 故障演练与复盘记录
summary: 用户报告“下单成功但一直没有票”，如何在十分钟内缩小范围？
---

## 按状态边界判断

先确定受影响场次和时间范围。按订单 ID 对照提交、发件箱、队列、去重与通知记录。区分没有出票和已经出票但客户端未收到通知，两者的恢复措施完全不同。

## 动手验证

```text
12:00:01 order=42 status=PENDING
12:00:02 outbox=e42 published
12:00:03 processed=e42 status=ISSUED
12:00:04 notify=timeout
12:02:00 客户端仍显示等待
```

## 独立练习

给出临时恢复、根因验证和长期改进各一项。如果数据库只有 PENDING 且发件箱未发布，如何改变判断？

## 参考解答

先让客户端查询权威状态，核实网关错误与订阅归属，增加重连补查和通知重试。第二种情况应检查 Relay 的领取租约和发布确认。复盘记录触发条件、发现延迟、恢复用时及有负责人的改进项。

## 官方参考

- [sre.google](https://sre.google/workbook/table-of-contents/)
