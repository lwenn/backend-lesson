---
id: design-pay
title: 支付回调、重复通知与对账
summary: 支付渠道重发成功通知，或订单已取消却收到真实扣款，怎样做到两账分明且一分不错？
---

## 支付状态机与两账分离

引入外部支付渠道后，绝对不能把“浏览器跳转成功页”当成付款凭证，也不能将**外部资金流水（支付单）**与**内部履约状态（业务订单）**混成一张状态表。支付单记录“渠道确实收了多少钱”，业务订单记录“系统是否给了票”。两者分开后，即使订单已经超时取消，随后才到达的真实扣款通知也能被如实记账并自动转入退款：

```text 支付状态机与两账分离
[ 外部支付渠道 Webhook ]  --->  1. 验签(HMAC/RSA) + 核对商户号/金额/币种
        |
        v
+-----------------------------------+       +-----------------------------------+
| 资金流水表 payment_ledger         |       | 业务订单表 orders                 |
| UNIQUE(channel, channel_tx_id)    | ----> | PENDING ---> PAID / ISSUED        |
| WAIT_PAY -> SUCCEEDED -> REFUNDED |       |    |                              |
+-----------------------------------+       |    +--> EXPIRED/CANCELLED (超时)   |
        |                                   +-----------------------------------+
        | 若流水成功但订单已 EXPIRED                      |
        +----------------------------------------> 记录异常差异单 -> 触发自动退款
```

处理 Webhook 回调的**安全校验要点**必须放在解析业务之前执行：
1. **验签与防篡改**：对原始请求体（Raw Body）使用渠道公钥或商户密钥做 RSA/HMAC-SHA256 验签，采用常量时间比较（`hmac.Equal`）防止时序攻击。
2. **时间戳防重放**：检查通知头时间戳与本地时钟偏差（如不超过 5 分钟），记录渠道事件 ID。
3. **核对四要素**：验签通过后，核对本地 `order_id`、收款商户号（`merchant_id`）、金额（最小货币单位整数 `amount_cents`）与币种（`currency`），任何一项不符都必须记为异常挂起，绝不能静默忽略。

## 资金流水表设计与案例推演

为避免重复回调导致重复入账，流水表必须以 `(channel, channel_tx_id)` 建立唯一约束：

```sql PostgreSQL · 资金流水与回调核对表结构
CREATE TABLE payment_ledger (
  id             BIGSERIAL PRIMARY KEY,
  channel        TEXT NOT NULL,
  channel_tx_id  TEXT NOT NULL,
  order_id       BIGINT NOT NULL,
  amount_cents   BIGINT NOT NULL,
  currency       TEXT NOT NULL DEFAULT 'CNY',
  status         TEXT NOT NULL, -- SUCCEEDED / MISMATCH / REFUND_PENDING / REFUNDED
  raw_payload    JSONB NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (channel, channel_tx_id)
);
```

构造三份本地模拟通知验证分支逻辑：
- 通知 1：渠道交易 `p1`、订单 `42`、金额 `9900` 分 → 插入 `payment_ledger` 并将 `PENDING` 订单推进为出票。
- 通知 2：完全相同的 `p1` 重放 → 命中 `UNIQUE(channel, channel_tx_id)` 且金额/订单完全一致，不改余额、只记录重复投递日志并返回 `200 OK`。
- 通知 3：同一 `p1` 但携带异常金额 `990` 分 → 绝不能按普通重复返回成功，也不可再次入账，应写入独立差异告警表留待人工/自动核查。

## 实验：在 PostgreSQL 把差异变成待处理清单

日终对账不能只比对“总额是否一致”：因为一笔少记与一笔多记在总额上可能恰好抵消。必须在 **PostgreSQL** 中使用 `FULL JOIN` 和 `IS DISTINCT FROM` 对两侧账单逐笔比对（注意这两项均为 PostgreSQL 标准支持语法，部分其他数据库不支持 `FULL JOIN` 或 `IS DISTINCT FROM`）：

```sql PostgreSQL · 双向逐笔对账查询
WITH channel(txid, cents) AS (
  VALUES ('p1', 9900), ('p2', 9900), ('p4', 100)
),
ledger(txid, cents) AS (
  VALUES ('p1', 9900), ('p3', 9900), ('p4', 10)
)
SELECT txid,
       c.cents AS paid,
       l.cents AS booked,
       CASE
         WHEN c.txid IS NULL THEN 'local_only'      -- 本地有账、渠道无单（警惕伪造或跨日）
         WHEN l.txid IS NULL THEN 'channel_only'    -- 渠道扣了钱、本地漏记（必须补账或退款）
         ELSE 'amount_mismatch'                     -- 双边都有但金额不一致
       END AS reason
FROM channel c
FULL JOIN ledger l USING (txid)
WHERE c.cents IS DISTINCT FROM l.cents
ORDER BY txid;
```

上例中 `p2` 与 `p3` 都是 `9900` 分，汇总总额完全相等，但逐笔全外连接能立刻抓出两条单边差异（`channel_only` 与 `local_only`）和一条金额差异（`p4`：`100` vs `10`）。遇到跨零点结算的疑似单边记录时，先核对渠道时区与日切截止时间，等次日文件齐备后再定性。

## 独立练习

当订单已因超时取消，但渠道真实有效的扣款回调刚刚到达时，为什么不能直接恢复库存继续出票？日终核对应当使用哪两侧原始数据？

## 参考解答

库存一旦超时释放，可能已被下一位合法买家抢走，强行恢复或继续出票会直接导致超卖。正确做法是在 `payment_ledger` 登记真实收款事实，生成待退款异常记录并绑定唯一 `refund_request_id` 发起原路退款。日终核对必须使用“支付渠道官方清算对账单”与“本地 `payment_ledger` 原始资金流水表”双向逐笔匹配，分别列出单边单、金额差异和状态差异。

## 验收清单

- [ ] 从模拟账单找出两笔单边记录和一笔金额差异。 <!-- id:design-pay-1 -->
- [ ] 给出重复回调与已取消订单收款的处理记录。 <!-- id:design-pay-2 -->

## 官方参考

- [PostgreSQL · 连接查询与 FULL JOIN](https://www.postgresql.org/docs/current/queries-table-expressions.html#QUERIES-JOIN)
- [Stripe · Webhook 签名校验与幂等处理](https://docs.stripe.com/webhooks)
