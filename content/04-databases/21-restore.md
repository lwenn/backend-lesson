---
id: restore
title: 备份、恢复演练与业务核对
summary: 备份任务每天成功，能保证误删后 15 分钟内恢复吗？
---

## 分别验证 RPO 与 RTO

恢复点目标约束能丢多少数据，恢复时间目标约束服务中断多久。逻辑备份适合选择性迁移，按时间点恢复还需要一致的基础备份和连续 WAL 归档。

假设 12 点误删，最新可用快照是凌晨零点，导入只需 5 分钟。服务虽然能很快启动，却缺了近 12 小时数据。反过来，日志齐全但重放需要两小时，数据损失很小也可能超过允许的停机时间。恢复演练要分别记录能恢复到哪里和恢复花了多久。

## 动手验证

```sh
# 仅使用本地独立演练库，执行前确认名称未被占用
pg_dump -Fc goticket -f ticket.dump
createdb ticket_drill
pg_restore --exit-on-error -d ticket_drill ticket.dump
psql ticket_drill -c 'SELECT status,count(*) FROM orders GROUP BY status'
```

示例需要 PostgreSQL 客户端和本地建库权限，先确认连接参数指向练习实例。计时从取到备份文件前开始，直到应用能够读取并核对订单。除按状态计数，还要抽查最近订单、余票守恒和发件箱记录。在隔离环境禁用真实消息投递，避免演练时重复通知。

## 独立练习

凌晨两点完成快照，上午十点发生误删。只有这份快照，能恢复到 09:59 吗？如何决定何时重新开放出票？

## 参考解答

不能。恢复到独立环境后检查库存守恒、订单唯一性、待投递事件和外部出票结果。先核对外部已经完成的动作，再恢复消费者。把回放、核对和流量切换都计入 RTO。

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/continuous-archiving.html)
