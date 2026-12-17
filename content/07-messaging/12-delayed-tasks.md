---
id: delayed-tasks
title: 延时关单与后台任务去重
summary: 对比五种延时任务实现方案（扫表、ZSET、TTL+DLX、时间轮、专用队列），用数据库条件迁移守住超时关单一致性。
---

## 五种延时任务方案深度对比

用户下单后如果 15 分钟未付款，系统需要自动取消订单并释放占用库存。工程上常见的五种延时调度方案各有明显取舍：

| 方案 | 底层实现机制 | 优点 | 核心缺陷与适用规模 |
| --- | --- | --- | --- |
| **1. 数据库定时扫表** | Cron 周期扫描 `WHERE status='PENDING' AND expires_at <= now()` | 零额外中间件、事务最可靠 | 轮询间隔带来数秒至分钟级误差；百万级大表必须建部分索引，否则全表扫描直接拖垮数据库 |
| **2. Redis ZSET 轮询** | 到期时间戳作 Score 写入 ZSET，Worker 定期拉取到期元素 | 毫秒级触发精度、吞吐极高 | 多实例轮询需用 Lua 原子抢占防止重复出队；无原生死信与持久化重放保证，受限于 Redis 内存 |
| **3. RabbitMQ TTL + DLX** | 消息发进带 TTL 的队列，过期后流转死信交换机（DLX）投递给消费者 | 复用现有 RabbitMQ 栈，自带持久化 | **单队列混用不同 TTL 会发生队头阻塞**（Broker 只检查队头是否过期），通常需拆成 5s/1m/15m 等多条阶梯队列 |
| **4. 时间轮算法** | 环形槽位数组 + 指针按 Tick 推进，槽位挂任务链表（可套多层轮） | 插入与触发均为 `O(1)` 复杂度，海量定时极省 CPU | 纯内存实现进程重启会丢失，通常作为 Netty/Kafka/Go 定时器内部引擎，业务使用需配磁盘日志 |
| **5. 专用延时组件** | Go [Asynq](#library/asynq)（封装 Redis 原子出队与重试）或 RocketMQ 定时消息 | 支持任意精度延迟、自带重试退避与监控面板 | 引入对应组件运维成本；消费端若发生严重积压，触发时间仍会被推迟 |

```text 时间轮算法原理（Hashed Timing Wheel）与 Redis ZSET 原子出队对比
时间轮（以 60 槽、每秒走 1 格为例，适合单机海量定时任务 O(1) 触发）：
       [槽 0] ──▶ [槽 1] ──▶ [槽 2] ──▶ ... ──▶ [槽 15: 任务 A(round=0), 任务 B(round=15)]
         ▲                                                      │ (指针走到槽 15 时：
         └─────────────── 指针每秒走 1 格 ◀──────────────────────┘  round==0 的 A 立刻触发；B 的 round 减 1 等下圈)

Redis ZSET 原子出队（多 Worker 并发安全抢占）：
  普通写法（有竞态！）：Worker 1 和 2 同时 ZRANGEBYSCORE 拿到同一条订单 42 ──▶ 重复关单！
  正确 Lua 原子脚本：在 Redis 单线程内把「查到期集合 + ZREM 删掉」打包一次执行，仅抢删成功者执行！
```

在 Go 服务中，如果已经部署 Redis 又不想手写 ZSET 原子出队和退避逻辑，可以直接选用 [Asynq](#library/asynq) 发送带 `asynq.ProcessIn(15 * time.Minute)` 的关单任务，同时搭配低频数据库兜底扫表巡检，防止极端情况下任务丢失产生永久占座。

## 任务只是触发器，状态机校验仍在数据库

很多初学者把延时消息当成「时间到了就一定执行关单的命令」，这是危险的误区。网络抖动、时钟轻微偏移或队列积压都会让任务提前或延后到达：

```text 延时触发器与数据库状态机守门
  [14:00 下单] ──▶ DB: orders(status=PENDING, expires_at=14:15)
        │
        ├──▶ 投递延时关单提醒 (14:15 触发)
        │
        ▼ (可能出现三种并发/延迟到达现场)
  场景 1：14:14 支付成功已改为 PAID ──▶ 14:15 关单任务到达 ──▶ DB 条件更新 0 行（安全忽略）
  场景 2：14:15 积压导致 14:18 才到 ──▶ 仍未支付 ──▶ DB 核对 expires_at <= now() 满足 ──▶ 关单还库存
  场景 3：14:15 关单任务刚还完库存  ──▶ 14:16 收到迟到支付回调 ──▶ 绝不改回 PAID，转自动原路退款！
```

因此，**延时任务本身永远只是一个「到期提醒触发器」**——它只负责叫醒 Worker 去检查这笔订单，真正决定能不能关单和返还库存的，永远是数据库事务内的最新状态和 `expires_at` 条件校验。

## 动手验证：部分索引、CTE 关单与 Lua 原子抢占

下面的 PostgreSQL 语句演练了为低频兜底扫表建立部分索引（只索引少数未付款订单，避免扫描上千万历史已完结订单），以及原子关单返还库存的 CTE：

```sql 订单超时部分索引与 CTE 原子关单返还库存
ALTER TABLE orders ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS qty INT NOT NULL DEFAULT 1;

-- 仅索引待支付订单，将兜底扫表体积控制在千分之一量级
CREATE INDEX IF NOT EXISTS idx_orders_pending_expires
  ON orders (expires_at)
  WHERE status = 'PENDING';

-- 收到延时关单任务时在事务内执行条件迁移
WITH expired AS (
  UPDATE orders
  SET status = 'CANCELLED', updated_at = now()
  WHERE id = $1
    AND status = 'PENDING'
    AND expires_at <= now()
  RETURNING event_id, qty
)
UPDATE events e
SET available_stock = available_stock + x.qty
FROM expired x
WHERE e.id = x.event_id;
```

若选择自研 Redis ZSET 方案，出队抢占也必须用 Lua 脚本保证原子性（不可拆成两次网络请求）：

```lua Redis ZSET 原子抢占到期任务脚本
-- KEYS[1] = delay_zset, ARGV[1] = now_unix_ms, ARGV[2] = batch_limit
local tasks = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, ARGV[2])
if #tasks > 0 then
  redis.call('ZREM', KEYS[1], unpack(tasks))
end
return tasks
```

## 独立练习

请模拟「支付成功回调先提交」「超时关单任务先提交」和「关单任务重复投递」三种顺序。如果订单在 15:00 因超时被关单释放了库存，15:01 却突然收到第三方支付渠道延迟送达的成功回调，该如何处理？

## 参考解答

支付先完成或任务重复投递时，由于状态已不是 `PENDING`，关单语句均更新 0 行，库存安全。当关单已经提交释放库存后才收到迟到的支付成功通知时，**绝不能直接把已释放库存的订单改回已支付**（否则会产生超卖），而应该按支付渠道单号标记为「重复/超时支付」，自动触发原路退款或进入异常对账工单。

## 官方参考

- [Asynq · 基于 Redis 的 Go 分布式任务队列](https://github.com/hibiken/asynq)
- [PostgreSQL · UPDATE 与 RETURNING CTE 语法](https://www.postgresql.org/docs/current/sql-update.html)
