---
id: grpc
title: gRPC 的状态、截止时间与重试
summary: Reserve 调用返回 DEADLINE_EXCEEDED，可以断言订单没创建吗？
---

## 传输结果与业务提交

gRPC 在 HTTP/2 流上传递消息，最终业务状态通常在 trailers。客户端超时只说明没在期限内获得结果，数据库可能已经提交。长连接应复用，单次调用单独传递截止时间。

## 动手验证

```proto
service Tickets {
  rpc Reserve(ReserveRequest) returns (Receipt);
}
message ReserveRequest { int64 event_id = 1; string request_id = 2; }
message Receipt { int64 order_id = 1; }
```

## 独立练习

给同一请求号连续发送两次，第一次提交后丢失响应。写下服务端要保存的字段，并区分参数错误与暂不可用的策略。

## 参考解答

以调用身份和请求号建立唯一约束，事务中保存参数摘要和订单结果。相同内容回放已有结果，冲突参数明确拒绝。INVALID_ARGUMENT 先修正输入；UNAVAILABLE 仅在幂等且仍有预算时退避重试。

## 官方参考

- [grpc.io](https://grpc.io/docs/guides/deadlines/)
