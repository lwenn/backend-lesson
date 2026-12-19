---
id: saga
title: Saga 与补偿操作
summary: 对比编排式与协同式 Saga，解决无隔离性引发的脏读覆盖风险，并通过步骤表与模拟回执验证幂等补偿。
---

## 编排式 vs 协同式，以及无隔离性的坑

当业务跨越「锁座 → 第三方渠道扣款 → 下游出票」多个独立服务且对方没有提供 `Try/Confirm` 预留接口时，每一步只能先提交各自的本地事务。如果第 3 步出票彻底失败，无法通过数据库 `ROLLBACK` 撤回已经发生的外部扣款，必须按依赖反方向发起**新的补偿事务**（例如调用渠道退款 API，再释放席位）。这种「一系列本地事务 + 对应逆向补偿」的长流程称为 **Saga**。

落地 Saga 有两种常见架构组织方式：

```text 编排式（Orchestration）vs 协同式（Choreography）
1) 编排式（中心协调器统一调度，推荐用于 3 步以上核心交易）：
   [Saga 编排器] ──1. 预留──▶ [库存服务]
         │
         ├──2. 扣款──────────▶ [支付服务]
         └──3. 出票 (失败!) ──▶ [出票服务] ──▶ 编排器按步骤表反向发起：退款 ─▶ 释放预留

2) 协同式（事件驱动接力，无中心节点，链路长时极难追踪状态）：
   [库存服务] ──事件──▶ [支付服务] ──事件──▶ [出票服务]
       ▲                                       │ (失败广播事件)
       └────────── 退款完成事件 ◀── [支付服务] ◀┘
```

相比传统 ACID 事务，Saga 最大的缺陷是**缺乏隔离性（No Isolation）**：第 1 步预留已经提交，第 2 步扣款也已经提交，此时外部其他查询或并发任务就能看到中间状态甚至篡改同一份数据（脏读与丢失更新）。工程上通常配合**语义锁（Semantic Lock）**缓解：在正向上步就把订单/席位标记为 `ISSUING` 或 `PENDING_COMPENSATION` 之类的中间状态锁，任何并发的改单、关单请求看到这个中间态都必须拒绝或排队，直到整个 Saga 走到 `COMPLETED` 或 `COMPENSATED` 终态再放开。

## 动手验证：步骤持久化与未知状态处理

```text Saga 正向、补偿与超时未知分支
  正向：预留 ──▶ 扣款 ──▶ 出票（每步记录“已发请求”与“已确认结果”）
  失败：核实确实未出票 ──▶ 发起退款 ──▶ 释放或恢复预留
  未知：出票接口超时 ──▶ 携带原出票号主动查单（绝不直接退款！）
```

把每一步拆成「请求已发送」和「结果已确认」：只有明确拿到出票失败回执才可以进入退款分支；如果只是请求超时，对方可能已经出票成功，贸然退款会导致买家既拿到票又收到退款。下面用 PostgreSQL 创建步骤跟踪表记录每步最新事实：

```sql
CREATE TABLE saga_steps (
  order_id    BIGINT NOT NULL,
  step_name   TEXT NOT NULL,          -- 'reserve' | 'pay' | 'issue' | 'refund'
  request_id  TEXT NOT NULL,          -- 幂等请求号，重试与查证复用
  status      TEXT NOT NULL,          -- 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'COMPENSATED'
  receipt     JSONB,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, step_name)
);
```

## 实验：记录一次未知结果

参照下表，使用模拟渠道逐步向 `saga_steps` 写入回执，严格检查只有明确的前置状态才允许状态推进：

| 观察到的事实 | 下一步允许操作 | 禁止的错误操作 |
| --- | --- | --- |
| 已收款，出票请求超时 | 保持 `issue` 为 `PENDING`，用原 `request_id` 主动查单 | 立即退款或释放席位 |
| 渠道明确返回出票失败，已发退款 | 写入 `issue=FAILED`、创建唯一 `refund` 记录并查证到账 | 失败重试时新建第二个 `request_id` |
| 退款完成且库存已释放 | 核对资金和库存后将 Saga 标为终态 | 收到迟到的旧失败通知后重复释放库存 |

在实验中手动把「退款完成」通知重放两次，再调换它与「退款受理」通知的到达顺序，观察带前置条件的 `UPDATE saga_steps SET status = 'COMPENSATED' WHERE order_id = $1 AND step_name = 'refund' AND status IN ('PENDING', 'FAILED')` 如何拦截重复补偿。若渠道先明确回报出票失败、事后却又发来出票成功凭据，必须立刻冻结自动流程并转人工对账。

## 独立练习

设计「出票接口超时」且随后发起「查证或退款接口也超时」的双重故障场景：此时页面应向用户展示什么状态？后台步骤表必须保留哪些信息才能支持恢复？

## 参考解答

第一步先用原出票 `request_id` 持续查证出票到底成没成，绝不跳过查证直接退款。确认未出票后发起退款时同样携带固定 `refund` 的 `request_id` 并保存尝试次数、渠道流水回执和下一次重试时间。前端页面应向用户展示「出票/退款处理中，请勿重复操作」，后台按退避策略自动轮询核实；超过恢复时限后触发告警转人工工单，杜绝重复扣款或重复放票。

## 验收清单

- [ ] 为出票超时和退款超时各写出查证路径。 <!-- id:saga-1 -->
- [ ] 重放并调换通知顺序，确认只释放一次库存。 <!-- id:saga-2 -->

## 官方参考

- [AWS 架构指南 · Saga 分布式事务模式](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/saga.html)
- [Microservices.io · Saga 模式详解](https://microservices.io/patterns/data/saga.html)
