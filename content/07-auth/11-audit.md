---
id: audit
title: 业务审计与隐私边界
summary: 客服代为退款后，怎样证明操作经过授权而不记录支付凭据？
---

## 审计表结构与防篡改业务语义

普通的 Nginx 访问日志或应用 `INFO` 日志只能证明“某 IP 在几点调用了 `/refund` 返回 403”，无法回答安全审计最关心的五个核心事实：**谁（Actor）、依据哪版策略/委托来源（Policy）、对哪项具体资源（Resource）、执行了什么业务动作（Action）、最终被允许还是被拒绝（Decision）**。

把操作者角色快照和策略版本一起落进结构化审计表，哪怕半年后该员工已调岗或策略已改版，事后复盘依然能还原当时的授权依据：

```sql 结构化安全审计表 DDL
CREATE TABLE audit_logs (
    id             BIGSERIAL PRIMARY KEY,
    occurred_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor_id       BIGINT NOT NULL,               -- 真实操作者编号（如客服 staff-8）
    actor_role     VARCHAR(32) NOT NULL,          -- 当时的角色快照
    action         VARCHAR(64) NOT NULL,          -- 如 'order.refund', 'event.create'
    resource_type  VARCHAR(32) NOT NULL,          -- 如 'order', 'event'
    resource_id    VARCHAR(64) NOT NULL,
    decision       VARCHAR(16) NOT NULL,          -- 'allowed' 或 'denied'
    policy_version VARCHAR(32) NOT NULL,          -- 裁决所依据的策略版本，如 'refund-v3'
    request_id     VARCHAR(64) NOT NULL,          -- 关联全链路追踪 ID
    metadata       JSONB NOT NULL DEFAULT '{}'    -- 仅放脱敏后的业务流水号，严禁存密码/Token/银行卡号
);

CREATE INDEX idx_audit_resource ON audit_logs (resource_type, resource_id, occurred_at DESC);
```

## 主业务回滚时，“拒绝审计事件”绝对不能一起丢失

写审计日志时有一个致命陷阱：**把“写拒绝审计”和“业务操作”塞在同一个事务里**！如果某笔越权退款被拦截、业务事务回滚，或者数据库触发异常回滚，顺带把刚插入的那条 `decision = 'denied'` 审计日志也回滚没了，攻击者的疯狂试探痕迹就会彻底蒸发！

```text 审计写入边界：成功事件同事务提交 vs 拒绝事件独立可靠落盘
1. 允许并执行成功 (decision = 'allowed'):
   [同一数据库事务 BEGIN]
     ├── UPDATE orders SET status = 'REFUNDED' ...
     └── INSERT INTO audit_logs (..., decision='allowed')
   [COMMIT]  ──▶ 业务改变与审计记录严格同生共死!

2. 鉴权/策略拦截拒绝 (decision = 'denied'):
   业务事务未开启或已 ROLLBACK!
     └── 经由【独立非事务数据库连接】或【本地高可靠持久审计通道】写入:
         {"actor":"staff-8","action":"refund","order":"42","decision":"denied","policy":"refund-v3","request_id":"r7"}
```

## 动手验证

参照上面 JSON 与表结构，分别设计同一笔订单的“被拒绝记录”与“审批通过后的成功记录”：

```json 拒绝尝试与成功执行的脱敏审计事件对比
{"actor":"staff-8","action":"order.refund","resource":"order:42","decision":"denied","policy":"refund-v3","request_id":"r7"}
{"actor":"supervisor-2","action":"order.refund","resource":"order:42","decision":"allowed","policy":"refund-v3","refund_no":"rf-9012","request_id":"r8"}
```

注意两条黄金红线：**隐私脱敏**（绝不把 JWT、SessionID、口令原文、身份证号或支付卡 CVV 写进 `metadata`）与**权限隔离**（审计表对普通业务账户只开放 `INSERT` 与受限管理只读查询，不允许任意 `UPDATE` 或 `DELETE` 篡改历史）。

## 独立练习

如果集中审计平台（例如远端日志中心或消息队列）暂时网络不可用，哪些业务行为可以继续先在本地缓冲，哪些高风险操作必须暂停拒绝放行？事后如何证明审计日志没有缺口？

## 参考解答

由业务合规等级决定失败关闭（Fail-Closed）还是失败开放（Fail-Open）：普通浏览类访问可依赖本地磁盘缓冲异步补发；但涉及资金退款、管理员提权、密钥轮换等高危动作应采取 Fail-Closed 策略——要求本地数据库事务或本地持久化 WAL 审计记录写入成功后才允许业务提交，再由独立中继转发到远端审计中心。核对缺口时可比对单调递增的审计序列号、业务资金流水号与中继转发水位，并定期对历史归档计算哈希校验。

## 官方参考

- [OWASP · 安全日志与审计备忘录](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
- [OWASP · 数据隐私与日志脱敏指南](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude)
