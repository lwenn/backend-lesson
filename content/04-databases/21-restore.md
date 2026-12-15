---
id: restore
title: 备份、恢复演练与业务核对
summary: 备份任务每天成功，能保证误删后 15 分钟内恢复吗？
---

## 分别验证 RPO 与 RTO

恢复点目标约束能丢多少数据，恢复时间目标约束服务中断多久。逻辑备份适合选择性迁移，按时间点恢复还需要一致的基础备份和连续 WAL 归档。

## 动手验证

```sh
# 仅使用本地独立演练库，执行前确认名称未被占用
pg_dump -Fc goticket -f ticket.dump
createdb ticket_drill
pg_restore --exit-on-error -d ticket_drill ticket.dump
psql ticket_drill -c 'SELECT status,count(*) FROM orders GROUP BY status'
```

## 独立练习

凌晨两点完成快照，上午十点发生误删。只有这份快照，能恢复到 09:59 吗？如何决定何时重新开放出票？

## 参考解答

不能。恢复到独立环境后检查库存守恒、订单唯一性、待投递事件和外部出票结果。先核对外部已经完成的动作，再恢复消费者。把回放、核对和流量切换都计入 RTO。

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/continuous-archiving.html)
