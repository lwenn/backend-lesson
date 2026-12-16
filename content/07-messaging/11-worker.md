---
id: '5.4'
title: 异步出票与实时通知
summary: 用 RabbitMQ 串起订单 API、Relay、Worker 和 WebSocket 网关。用一次中断测试来确认订单不会凭空消失。
isMilestone: true
---

## 准备与目标

1. 完成库存与发件箱表迁移，启动本地 RabbitMQ。
2. Worker 与 API 使用独立进程，通知仅推送给订单所属用户。

将一个订单号贯穿演练。先在交易库确认订单与发件箱一起出现，再到队列查看消息，最后核对 Worker 提交的订单状态与去重记录。每做完一步暂停一次，记录此时如果重启进程，哪项工作会由哪个组件恢复。

## 约定事件与重试规则

沿用[抢票实战](#read/2.5)的约定，API 提交订单与发件箱记录后返回 201 和可查询的订单 ID，订单状态为 PENDING。若接口改为只受理任务、尚未创建订单，可用 202 并提供任务查询地址，同时更新压测断言。将 order.created 路由到 ticket.issue，消费者使用手动确认。暂时失败经配置好的重试队列退避，超过上限或格式错误转入死信队列。

```json 事件示例 · 订单号按实际替换
{"msg_id":"order-created-42","order_id":42,"kind":"OrderCreated","schema_version":1}
```

schema_version 指定事件字段的解释方式。消费者要能区分支持的版本和无法解析的新版本。消息中的 order_id 用来定位订单，msg_id 用来区分是否已经处理过这次业务变化，两者不能随投递次数改变。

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

first_seen 只有在去重表实际插入新行时才返回编号。重复投递遇到唯一冲突便没有输出，后续 UPDATE 也不能再次生效。如果插入去重记录成功但订单根本不存在，必须避免把异常当作成功提交，否则下一次消费也会被挡住。

## 推送失败时如何补齐结果

若需要可靠通知，同一事务再写一条 TicketIssued 发件箱记录。网关验证用户身份后按用户路由发送，客户端用 msg_id 去重。断开 WebSocket 后重连，通过查询订单状态补齐结果。

通知是已经发生的事实的副本。若订单已为 ISSUED，但网关暂时无法推送，应只安排通知补发，不能重新走出票流程。客户端也可以用最初的订单编号查询结果。

## 容易忽略的细节

- 先启动绑定队列并检查路由，再发消息。RabbitMQ 的发布确认与消费 ACK 分别描述不同环节。
- 暂停消费者，向已绑定的队列发送一条消息。发布端仍然可以收到确认，队列中待处理数量加一，订单却还没有票号。恢复消费者后，再比较待处理、待确认和已出票的数量。

## 实验：模拟出票中断

1. 本地提交若干订单，Worker 在数据库提交后、ACK 前暂停。
2. 重启 Worker，统计重复消息、出票与去重表记录。
3. 送入一条不符合契约的测试消息，检查隔离队列，再用正常订单确认消费恢复。

正常结果是能观察到同一消息编号至少两次到达，但只有一次将订单从 PENDING 更新为 ISSUED。若根本没有第二次投递，检查是否开启了自动确认，以及暂停点是否真的位于提交与 ACK 之间。若两次都改变了状态，核对去重写入和订单修改是否使用了同一事务。

## 验收清单

- [ ] 每个成功受理的订单都能在数据库与发件箱查到。 <!-- id:c5_4_1 -->
- [ ] 重启后重复投递不会重复出票。 <!-- id:c5_4_2 -->
- [ ] 错误消息被隔离，正常消息继续消费。 <!-- id:c5_4_3 -->
- [ ] 客户端重连后可查到最终状态，能区分受理耗时与出票耗时。 <!-- id:c5_4_4 -->

## 官方参考

- [RabbitMQ · 两种确认](https://www.rabbitmq.com/docs/confirms)
