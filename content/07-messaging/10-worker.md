---
id: '5.4'
title: 异步出票与实时通知
summary: 用 RabbitMQ 串起订单 API、Relay、Worker 和 WebSocket 网关。用一次中断测试来确认订单不会凭空消失。
isMilestone: true
milestoneBadge: 实战 M5
---

## 准备与目标

1. 完成库存、订单与发件箱表迁移（`migrations/001_init.sql` 与 `002_outbox.sql`），启动本地 PostgreSQL 与 RabbitMQ。
2. Worker 与 API 使用独立进程，出票通知仅推送给订单所属用户。

用一个具体的订单号贯穿整场演练：先在交易库确认 `orders` 与 `outbox_events` 一起提交，再通过 Relay 观察消息进入 `ticket.issue` 队列，最后核对 Worker 提交的 `ISSUED` 状态与 `processed_events` 去重记录。每做完一步人为暂停一次，记录此时如果进程重启，哪项工作会由哪个组件自动恢复。

## 约定事件与重试规则

沿用[抢票实战](#read/2.5)的约定，API 在同一事务提交订单与发件箱记录后返回 `201` 和可查询的订单 ID，订单状态为 `PENDING`。将 `order.created` 路由到 `ticket.issue` 队列，消费者开启预取限流与手动确认。瞬时失败经配置好 TTL/DLX 的重试队列退避，超过上限或格式错误直接转入死信队列。

```json 事件示例 · 订单号按实际替换
{"msg_id":"order-created-42","order_id":42,"kind":"OrderCreated","schema_version":1}
```

`schema_version` 指定事件字段的解释方式。消费者遇到无法解析的高版本或非法 JSON 时应直接隔离到死信队列，避免堵死消费循环；`order_id` 用来定位订单，`msg_id` 用来唯一标识这次业务事件，两者绝不能随投递次数变化。

## 消费者主循环与显式事务出票

下面给出最小可理解的 `amqp091-go` 消费者主循环与 PostgreSQL 出票事务实现。循环监听 `ctx.Done()` 实现优雅退出，在途消息则严格用 `BEGIN` / `COMMIT` / `ROLLBACK` 包裹「写入去重表 + 更新订单状态」的 CTE 语句，提交成功后再调用 `msg.Ack(false)`。

```go internal/worker/issuer.go · 消费循环与去重出票事务
func RunIssuer(ctx context.Context, ch *amqp.Channel, pool *pgxpool.Pool) error {
	if err := ch.Qos(10, 0, false); err != nil {
		return err
	}
	msgs, err := ch.Consume("ticket.issue", "issuer-worker", false, false, false, false, nil)
	if err != nil {
		return err
	}

	for {
		select {
		case <-ctx.Done():
			return nil
		case msg, ok := <-msgs:
			if !ok {
				return fmt.Errorf("delivery channel closed")
			}
			err := processTicketMessage(ctx, pool, msg.Body)
			if err != nil {
				// 永久错误或超出重试次数直接隔离到 DLQ（requeue=false）
				_ = msg.Nack(false, false)
				continue
			}
			if err := msg.Ack(false); err != nil {
				return err
			}
		}
	}
}

func processTicketMessage(ctx context.Context, pool *pgxpool.Pool, body []byte) error {
	var evt struct {
		MsgID         string `json:"msg_id"`
		OrderID       int64  `json:"order_id"`
		SchemaVersion int    `json:"schema_version"`
	}
	if err := json.Unmarshal(body, &evt); err != nil || evt.SchemaVersion != 1 {
		return fmt.Errorf("invalid event payload: %w", err)
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var orderID, userID int64
	err = tx.QueryRow(ctx, `
		WITH first_seen AS (
			INSERT INTO processed_events (consumer, msg_id)
			VALUES ('issuer', $1)
			ON CONFLICT (consumer, msg_id) DO NOTHING
			RETURNING msg_id
		)
		UPDATE orders
		SET status = 'ISSUED', updated_at = now()
		WHERE id = $2
		  AND status = 'PENDING'
		  AND EXISTS (SELECT 1 FROM first_seen)
		RETURNING id, user_id`, evt.MsgID, evt.OrderID).Scan(&orderID, &userID)

	if errors.Is(err, pgx.ErrNoRows) {
		// 可能是重复投递或订单已取消；若订单根本不存在需报错排查
		var exists bool
		if chkErr := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM orders WHERE id = $1)`, evt.OrderID).Scan(&exists); chkErr != nil {
			return chkErr
		}
		if !exists {
			return fmt.Errorf("order %d not found, rollback dedup", evt.OrderID)
		}
		return tx.Commit(ctx)
	}
	if err != nil {
		return err
	}

	// 若需向 WebSocket 推送实时通知，也可在此同一事务插入 TicketIssued 发件箱记录
	return tx.Commit(ctx)
}
```

`first_seen` 只有在去重表实际插入新行时才返回编号。重复投递遇到唯一冲突便没有输出，后续 `UPDATE` 也不会再次生效。注意当 `QueryRow` 返回 `pgx.ErrNoRows` 时，代码专门检查了订单是否真实存在：如果订单根本不存在却提交了 `processed_events` 插入，就会错误地把后续补单后的重试一起挡掉，因此遇到异常必须靠 `defer tx.Rollback(ctx)` 回滚整笔事务。

## 推送失败时如何补齐结果

通知是已经发生的出票事实的副本。如果订单已在库里变为 `ISSUED`，但 WebSocket 网关暂时断线或用户离线，只应重新触发通知补发，绝不能重新走出票流程。客户端每次重连后用已确认的连续序号向服务端补拉，或者直接调用订单详情接口查询最新状态。

## 容易忽略的细节

- 先声明交换机、绑定队列并核对规则，再启动 API 与 Relay 发消息。RabbitMQ 的发布确认与消费 ACK 分别保护生产端和消费端两段链路。
- 暂停 Worker 时继续提交订单，可以清楚观察到接口依然快速返回 `201`、待出票消息在队列 `Ready` 中平稳缓冲；恢复 Worker 后，所有积压都能逐一转为 `ISSUED`。

## 实验：模拟出票中断

1. 本地提交若干订单，人为让 Worker 在 `tx.Commit(ctx)` 成功之后、调用 `msg.Ack(false)` 之前暂停或 `SIGKILL` 退出。
2. 重启 Worker，统计同一 `msg_id` 的投递次数、订单最终状态与 `processed_events` 记录数。
3. 手动向 `ticket.issue` 注入一条缺少 `order_id` 或非法 JSON 的坏消息，确认它被隔离到死信队列，随后再发正常订单确认消费未受阻塞。

正常结果是能观察到同一 `msg_id` 至少两次到达 Worker，但只有第一次将订单从 `PENDING` 更新为 `ISSUED`。若没有看到第二次投递，检查是否关闭了 `autoAck` 以及断点是否确实处于提交与 `Ack` 之间。

## 验收清单

- [ ] 每个成功受理的订单都能在数据库与发件箱查到。 <!-- id:c5_4_1 -->
- [ ] 重启后重复投递不会重复出票。 <!-- id:c5_4_2 -->
- [ ] 错误消息被隔离，正常消息继续消费。 <!-- id:c5_4_3 -->
- [ ] 客户端重连后可查到最终状态，能区分受理耗时与出票耗时。 <!-- id:c5_4_4 -->

## 官方参考

- [RabbitMQ · 发布确认与消费者确认](https://www.rabbitmq.com/docs/confirms)
- [amqp091-go · Go 客户端 API 文档](https://pkg.go.dev/github.com/rabbitmq/amqp091-go)
