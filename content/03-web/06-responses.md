---
id: responses
title: HTTP 状态与统一错误契约
summary: 支付方看到 200，却不知道订单是否已被创建。
---

## 先约定可观察的承诺

201 表示订单资源已创建，可以仍处于待出票；202 表示受理异步任务，应提供查询方式。错误用稳定业务码区分售罄和版本冲突，不能只看 409 决定重试。

## 动手验证

```http
HTTP/1.1 201 Created
Location: /api/v1/orders/42
Content-Type: application/json

{"code":"OK","data":{"id":42,"status":"PENDING"},"request_id":"r7"}
```

## 独立练习

第一次写完 JSON 后才发现事务提交失败，能补写 500 吗？调整操作顺序并说明网络中断时如何恢复。

## 参考解答

首次 Write 可能已隐式写出 200。应先提交再设置响应，若提交结果未知，用原幂等键查证。请求号用于关联一次尝试，业务幂等键应跨多次尝试保持不变。

## 官方参考

- [www.rfc-editor.org](https://www.rfc-editor.org/rfc/rfc9110)
