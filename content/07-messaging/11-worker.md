---
id: '5.4'
title: 异步出票与实时通知
summary: 用 RabbitMQ 串起订单 API、Relay、Worker 和 WebSocket 网关。用一次中断测试来确认订单不会凭空消失。
isMilestone: true
---

## 准备与目标

1. 完成库存与发件箱表迁移，启动本地 RabbitMQ。
2. Worker 与 API 使用独立进程，通知仅推送给订单所属用户。

## 约定事件与重试规则

沿用[抢票实战](#read/2.5)的约定，API 提交订单与发件箱记录后返回 201 和可查询的订单 ID，订单状态为 PENDING。若接口改为只受理任务、尚未创建订单，可用 202 并提供任务查询地址，同时更新压测断言。将 order.created 路由到 ticket.issue，消费者使用手动确认。暂时失败经配置好的重试队列退避，超过上限或格式错误转入死信队列。

```json 事件示例 · 订单号按实际替换
{"msg_id":"order-created-42","order_id":42,"kind":"OrderCreated","schema_version":1}
```

## 将去重和出票放在同一事务

下面是传给 pgx 的参数化 SQL，$1 是 msg_id，$2 是 order_id。由 Worker 在事务中执行。返回一行才触发后续通知。若返回空结果，核对是已处理、已取消还是订单缺失，缺失时先回滚并处理异常。

```sql Worker · 参数化 SQL
WITH first_seen AS (
  INSERT INTO processed_events(consumer,msg_id) VALUES('issuer',$1)
  ON CONFLICT DO NOTHING RETURNING msg_id
)
UPDATE orders SET status='ISSUED', updated_at=now()
WHERE id=$2 AND status='PENDING'
  AND EXISTS (SELECT 1 FROM first_seen)
RETURNING id,user_id;
```

## 推送失败时如何补齐结果

若需要可靠通知，同一事务再写一条 TicketIssued 发件箱记录。网关验证用户身份后按用户路由发送，客户端用 msg_id 去重。断开 WebSocket 后重连，通过查询订单状态补齐结果。

## 容易忽略的细节

- 先启动绑定队列并检查路由，再发消息。RabbitMQ 的发布确认与消费 ACK 分别描述不同环节。

## 实验：模拟出票中断

1. 本地提交若干订单，Worker 在数据库提交后、ACK 前暂停。
2. 重启 Worker，统计重复消息、出票与去重表记录。
3. 送入一条不符合契约的测试消息，检查隔离队列，再用正常订单确认消费恢复。

## 验收清单

- [ ] 每个成功受理的订单都能在数据库与发件箱查到。 <!-- id:c5_4_1 -->
- [ ] 重启后重复投递不会重复出票。 <!-- id:c5_4_2 -->
- [ ] 错误消息被隔离，正常消息继续消费。 <!-- id:c5_4_3 -->
- [ ] 客户端重连后可查到最终状态，能区分受理耗时与出票耗时。 <!-- id:c5_4_4 -->

## 官方参考

- [RabbitMQ · 两种确认](https://www.rabbitmq.com/docs/confirms)
