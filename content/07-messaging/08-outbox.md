---
id: outbox
title: 可靠投递与事务发件箱
summary: 订单写入成功后，如果进程在发消息之前退出，Worker 要从哪里找回待出票的订单？
---

## 让订单与事件一起提交

给每次业务变化一个稳定的 msg_id。把「扣库存、创建 PENDING 订单、写入 outbox」放到同一个 PostgreSQL 事务。将下方两张表加入项目迁移。

```sql migrations/002_outbox.sql
CREATE TABLE outbox_events (
  msg_id TEXT PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders(id),
  kind TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ
);
CREATE TABLE processed_events (
  consumer TEXT NOT NULL,
  msg_id TEXT NOT NULL,
  PRIMARY KEY(consumer, msg_id)
);
```

## 在订单事务提交之前插入事件

下列代码放在订单插入成功之后。单进程 Relay 轮询未发送记录，向持久化队列发布持久消息，检查发布确认和不可路由返回后再更新 published_at。多实例要增加带过期时间的领取机制。

```go order_repo.go · 插入片段
msgID := fmt.Sprintf("order-created-%d", orderID)
_, err = tx.Exec(ctx,
    "INSERT INTO outbox_events(msg_id,order_id,kind) VALUES($1,$2,$3)",
    msgID, orderID, "OrderCreated")
if err != nil { return 0, err }
// 由原函数执行 tx.Commit(ctx)，记得导入 fmt
```

## 验证三个崩溃窗口

消费端将处理记录和业务更新放在一个事务里，成功提交后才 ACK。把下列三个时刻依次变成测试用例。

| 停止时机 | 恢复时能看到什么 | 如何处理 |
| --- | --- | --- |
| 数据库提交前 | 订单与事件均未提交 | 同一幂等键重试请求 |
| 消息发布后，回写前 | 发件箱仍显示待发 | 允许重复发送，复用 msg_id |
| 出票提交后，ACK 前 | 同一条消息再次到达 | 去重表阻止第二次业务变更 |

## 容易忽略的细节

- 外部出票或推送仍需幂等接口或独立的可靠通知记录。Redis Pub/Sub 可提供实时提示，断线恢复应查询已持久化状态。

## 官方参考

- [RabbitMQ · 两种确认](https://www.rabbitmq.com/docs/confirms)
