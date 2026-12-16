---
id: grpc
title: gRPC 的状态、截止时间与重试
summary: Reserve 调用返回 DEADLINE_EXCEEDED，可以断言订单没创建吗？
---

## 传输结果与业务提交

一次普通 RPC 包含请求消息、响应消息和最终状态。服务端可以已发送 HTTP 200 的响应头，随后在尾部元数据中报告 gRPC 错误。因此统计调用成功率要读取 RPC 的最终状态。参数不合法应修正请求，资源不足要检查限制，临时不可用才适合评估退避重试。

gRPC 在 HTTP/2 流上传递消息，本次 RPC 的最终状态通常在尾部元数据 trailers 中。客户端超时只说明没在期限内获得结果，数据库可能已经提交。长连接应复用，单次调用单独传递截止时间。

## 动手验证

```proto
service Tickets {
  rpc Reserve(ReserveRequest) returns (Receipt);
}
message ReserveRequest { int64 event_id = 1; string request_id = 2; }
message Receipt { int64 order_id = 1; }
```

按定义模拟一次调用。客户端给出场次 1 和稳定的请求号 r7，设截止时间 300ms。服务在 280ms 提交订单，回包耗时 40ms。客户端看到 DEADLINE_EXCEEDED，服务却已有订单。恢复时从已认证用户和 r7 查找原结果。新的一次尝试可以有不同的追踪编号，业务请求号必须保持一致。

## 独立练习

给同一请求号连续发送两次，第一次提交后丢失响应。写下服务端要保存的字段，并区分参数错误与暂不可用的策略。

## 参考解答

以调用身份和请求号建立唯一约束，事务中保存参数摘要和订单结果。相同内容回放已有结果，冲突参数明确拒绝。INVALID_ARGUMENT 先修正输入；UNAVAILABLE 仅在幂等且仍有预算时退避重试。

## 官方参考

- [grpc.io](https://grpc.io/docs/guides/deadlines/)
