---
id: audit
title: 业务审计与隐私边界
summary: 客服代为退款后，怎样证明操作经过授权而不记录支付凭据？
---

## 审计记录需要业务语义

保留操作者、授权来源、资源、动作、结果、发生时间和请求号。业务成功事件与状态修改同事务提交；被拒绝的尝试不能跟着回滚丢失，应有独立的受控记录路径。

## 动手验证

```json
{"actor":"staff-8","action":"refund","order":42,"decision":"denied","policy":"refund-v3","request_id":"r7"}
```

## 独立练习

审计平台暂时不可用，哪些行为可以缓冲，哪些需要暂停？如何证明日志缺口？

## 参考解答

按业务合规要求定义失败策略。高风险操作可要求本地持久审计成功才提交，后台可靠转发。对照业务流水、事件唯一号和转发水位核对缺口。限制访问权限、保存期限和敏感字段。

## 官方参考

- [cheatsheetseries.owasp.org](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
