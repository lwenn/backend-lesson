---
id: event-order
title: 同一订单的事件顺序
summary: 网络重投和并行消费会让事件乱序到达。对比增量事件与带单调版本号的完整快照。
---

## 为什么「单队列单生产者」依然会乱序

很多初学者以为「只建一个队列、只有一个生产者按序发出 `创建(v1) → 支付(v2) → 取消(v3)`，下游就一定按 `v1 → v2 → v3` 落库」。实际上只要进入异步分布式链路，以下三个环节都会把顺序打乱：

1. **生产端并发发送**：同一笔订单的两个请求（例如支付回调与用户取消几乎同时触发）落到两台 API 实例，或同一进程内两个协程走不同 Connection/Channel 并发调用 `Publish`，先发生的请求可能因网络抖动晚进队列。
2. **失败重试队列重入**：`v2` 消费时刚好遇到下游短暂超时，被投进 `retry.5s` 延时队列等待重投；而紧随其后发出的 `v3` 没有出错，直接消费成功先落库，5 秒后 `v2` 才重新出队到达。
3. **多消费者并发拉取**：队列里消息虽然排成一列，但 Worker A 取走 `v2` 后遇到 GC 停顿卡住 200ms，Worker B 同时取走 `v3` 并抢先提交数据库。

## 局部有序 vs 全局有序的工程取舍

既然异步系统天然容易乱序，能不能强制所有消息排成绝对的一条线？这需要看清**局部有序**与**全局有序**的代价差异：

| 策略 | 实现方式 | 吞吐与阻塞影响 | 适用场景 |
| --- | --- | --- | --- |
| **全局有序** | 全业务只用 1 个队列/1 个分区，且全集群仅允许 1 个单线程消费者 | 吞吐被单核单连接死死锁住；任意一笔订单慢查询或报错重试会阻塞全站所有人的订单 | 极低频全局配置变更（绝大多数业务禁止使用） |
| **局部有序** | 按 `order_id` 哈希路由到固定分区/分片队列，每个分片由单协程串行消费 | 不同订单可跨分片高度并发，互不阻塞；同一订单极大概率按序到达 | **订单状态同步**（仍须配合版本号兜底防重试乱序） |

即便做好了按 `order_id` 路由的局部有序，只要业务允许「单条消息失败进入延时重试队列」或存在跨机房重放，或者靠不同机器本地时间戳覆写（受[时钟偏差](#read/clock-skew)影响极大），最终消费端仍然必须靠**主库事务内的单调版本号**做最后一道防线。

## 增量事件 vs 带版本号的完整快照

解决乱序覆盖的关键，是让每笔订单在主库事务内维护严格递增的整型 `version`，并区分事件载荷形态：

```text 增量乱序丢账 vs 带版本号的完整快照条件更新
场景 A：增量事件（金额变动），仅靠版本号跳过旧消息会漏记！
  初始余额=100 ──▶ 先到 v3 (-20元) => 余额错算成 80
                   后到 v2 (+50元) => 若判断 2 < 3 直接丢弃 => 余额永远少了 50！

场景 B：带版本号的完整状态快照（条件覆盖）
  投影当前 v1 (PENDING) ──▶ 先到 v3 (CANCELLED, version=3) => WHERE version < 3 生效，更新为 v3
                            后到 v2 (PAID, version=2)      => WHERE version < 2 更新 0 行（安全拦截）
                            重投 v3 (CANCELLED, version=3) => WHERE version < 3 更新 0 行（幂等跳过）
```

因此，展示订单最新状态的读模型适合用**「完整快照 + 单调版本号条件更新」**；而涉及资金、库存增减的独立流水，每笔变动必须带唯一账务事件 ID 按明细落账，绝不能用跳过旧版本的逻辑直接丢弃。

## 完整快照条件更新 SQL 与 Go 消费逻辑

下面的 PostgreSQL 语句与 Go 消费处理示例展示了如何把快照投影更新与迟到资金事件的对账兜底结合起来：

```sql 订单投影表条件更新（含并发与重投防护）
CREATE TEMP TABLE order_projection (
  order_id BIGINT PRIMARY KEY,
  status   TEXT NOT NULL,
  version  INT NOT NULL
);

INSERT INTO order_projection VALUES (42, 'PENDING', 1);

-- 先到 v3 取消事件，条件成立，更新为 v3
INSERT INTO order_projection (order_id, status, version)
VALUES (42, 'CANCELLED', 3)
ON CONFLICT (order_id) DO UPDATE
SET status = excluded.status, version = excluded.version
WHERE order_projection.version < excluded.version
RETURNING *;

-- 迟到的 v2 支付事件或重投 v3 到达，条件不成立，返回 0 行
```

```go internal/consumer/order_projection.go · Go 消费乱序与资金事件处理
func HandleOrderSnapshot(ctx context.Context, tx pgx.Tx, evt OrderEvent) error {
	// 1. 若事件携带真实资金支付流水，先按账务流水唯一 ID 幂等落账，绝不因版本落后而丢失资金事实
	if evt.Kind == "OrderPaid" {
		if err := recordPaymentLedgerIdempotent(ctx, tx, evt.PaymentID, evt.OrderID, evt.AmountCents); err != nil {
			return err
		}
	}

	// 2. 用带单调版本号的条件更新推进订单投影状态
	tag, err := tx.Exec(ctx, `
		INSERT INTO order_projection (order_id, status, version)
		VALUES ($1, $2, $3)
		ON CONFLICT (order_id) DO UPDATE
		SET status = EXCLUDED.status, version = EXCLUDED.version
		WHERE order_projection.version < EXCLUDED.version`,
		evt.OrderID, evt.Status, evt.Version,
	)
	if err != nil {
		return err
	}

	// 3. 更新 0 行说明库里已有更新或相同版本：核查是否发生「已取消订单却收到迟到支付」
	if tag.RowsAffected() == 0 && evt.Kind == "OrderPaid" {
		return triggerRefundIfCancelled(ctx, tx, evt.OrderID, evt.PaymentID)
	}
	return nil
}
```

当 `tag.RowsAffected() == 0` 时，对于纯状态展示更新可以直接安全提交并回复 ACK（实现乱序拦截与重投幂等）；但如果延迟到达的 `v2` 代表一笔已经真实扣款的支付事件，而主投影已是 `v3 (CANCELLED)`，代码必须触发 `triggerRefundIfCancelled` 写入退款单或人工对账工单，而不能当作无事发生。

## 独立练习

假设每条订单事件都携带当前完整状态快照与单调版本号 `version`，按上例先到 `v3` 后到 `v2`，订单投影表的最终状态是什么？如果 `v2` 同时承担着向财务系统记账的动作，能只因为投影表更新了 0 行就直接忽略 `v2` 吗？

## 参考解答

订单状态投影表最终保留 `v3`（`CANCELLED`）。但财务记账属于独立账务动作，不能只看投影状态决定跳过，而必须按账务事件 ID 幂等落账并结合业务规则触发后续退款或人工对账。在队列侧按订单 ID 路由或单线程串行消费只能减少乱序概率，在失败重试与跨节点并发下，版本号条件更新和独立去重始终不可或缺。

## 官方参考

- [RabbitMQ · 消费者与投递保证](https://www.rabbitmq.com/docs/consumers)
- [PostgreSQL · INSERT ON CONFLICT 幂等更新](https://www.postgresql.org/docs/current/sql-insert.html)
