---
id: outbox
title: 可靠投递与事务发件箱
summary: 订单写入成功后，如果进程在发消息之前退出，Worker 要从哪里找回待出票的订单？
---

## 让订单与事件一起提交

试着把数据库和消息代理的写入调换顺序。先提交订单，进程可能在发布前退出，留下无人处理的 PENDING 订单。先发消息，消费者又可能在订单提交前查不到记录，甚至遇到订单回滚。两次独立操作没有任何一种简单排序可以消除这两个窗口。

发件箱把跨系统的一次交接拆开。先在同一数据库事务里保存订单和需要发送的事实，再让可重启的转发进程 Relay 读取未发送记录。这样只要订单存在，就能从库里查到它对应的发布意图。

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

outbox_events 回答哪些消息还需要发，processed_events 回答某个消费者已经处理过哪些消息。同一个事件允许出票和统计各处理一次，所以后者用消费者名称和消息编号共同作主键。发送成功之后仍要保留足够的核对记录。

## 验证三个崩溃窗口

消费端将处理记录和业务更新放在一个事务里，成功提交后才 ACK。把下列三个时刻依次变成测试用例。

| 停止时机 | 恢复时能看到什么 | 如何处理 |
| --- | --- | --- |
| 数据库提交前 | 订单与事件均未提交 | 同一幂等键重试请求 |
| 消息发布后，回写前 | 发件箱仍显示待发 | 允许重复发送，复用 msg_id |
| 出票提交后，ACK 前 | 同一条消息再次到达 | 去重表阻止第二次业务变更 |

## 容易忽略的细节

- 外部出票或推送仍需幂等接口或独立的可靠通知记录。Redis Pub/Sub 可提供实时提示，断线恢复应查询已持久化状态。
- 设出票方已经生成票号，但响应在网络中丢失。Worker 重试时仍携带原出票请求号，出票方应返回第一次的票号。若每次重试都生成新的请求号，本地的消息去重也无法阻止对方再次出票。

## 官方参考

- [RabbitMQ · 两种确认](https://www.rabbitmq.com/docs/confirms)
