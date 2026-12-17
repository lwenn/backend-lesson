---
id: grpc
title: gRPC 的帧结构、四种模式与状态治理
summary: 看懂 gRPC 如何把 Protobuf 跑在 HTTP/2 帧上，掌握四种流式模式、状态码重试表、Deadline 跨服务传播与拦截器写法。
---

## gRPC 在 HTTP/2 上长什么样，以及四种 RPC 模式

很多同学好奇 gRPC 和普通 HTTP/2 API 到底有什么区别。其实 gRPC 就是把 Protobuf 装进 HTTP/2 的 `DATA` 帧里，并在请求结束时用 **HTTP/2 Trailers（尾部元数据）** 报告最终的 `grpc-status`：

```text gRPC over HTTP/2 报文结构示意图
请求:
  HTTP/2 HEADERS : POST /tickets.v1.Tickets/Reserve, content-type: application/grpc, grpc-timeout: 300m
  HTTP/2 DATA    : [1B 是否压缩标志] [4B 大端消息长度] [Protobuf 二进制载荷]

响应:
  HTTP/2 HEADERS : :status: 200, content-type: application/grpc   <-- 注意 HTTP 状态永远先写 200！
  HTTP/2 DATA    : [1B 压缩标志] [4B 长度] [Receipt Protobuf 载荷]
  HTTP/2 TRAILERS: grpc-status: 0 (OK), grpc-message: ""         <-- 真正的成败写在尾部 Trailers！
```

正因为 HTTP 状态先发了 `200`，所以监控和代码**绝不能看 HTTP 200 就以为成功，必须读取 `grpc-status`（或 Go 返回的 `err`）**！利用 HTTP/2 双向流能力，gRPC 支持 4 种调用模式：
- **Unary（一元 RPC）**：一问一答（如 `Reserve` 下单，90% 内部接口使用）；
- **Server Streaming（服务端流）**：发 1 个请求，持续推回多条数据（如实时场次余票/出票进度流）；
- **Client Streaming（客户端流）**：连续发多条数据，最后收 1 个汇总结果（如批量上传核销日志）；
- **Bidirectional Streaming（双向流）**：双方独立收发流（如实时聊天、在线协同选座推送）。

## 状态码分类、Deadline 传播与拦截器

客户端发出一次 gRPC 调用，不仅要把 `context.WithTimeout` 转换成协议头 `grpc-timeout` 发给下游（实现**跨微服务整条调用链共享同一个剩余截止时间**），遇到错误时还必须严格按状态码决定能否重试：

| gRPC 状态码 | 含义与常见场景 | 客户端能否重试？ |
| --- | --- | --- |
| `INVALID_ARGUMENT` | 入参校验不合法（例如数量 <= 0） | **严禁重试**（应立刻修输入） |
| `NOT_FOUND` / `PERMISSION_DENIED` | 资源不存在 / 无权限 | 不重试 |
| `UNAVAILABLE` | 节点重启、连接瞬断 | 可在**幂等 + 剩余预算充足**下退避重试 |
| `RESOURCE_EXHAUSTED` | 触发限流或配额不足 | 退避重试或触发降级 |
| `DEADLINE_EXCEEDED` | 超过截止时间（**结果未知！**） | 写操作可能已落库！必须用原幂等键查证或防重 |

在 Go gRPC 工程里，通用日志、鉴权、指标和超时注入不需每个方法手写，而是像 Gin 中间件一样挂在 **Unary Interceptor（拦截器）** 上统一拦截执行。

## 动手验证

下面的 `.proto` 契约与 Go 代码片段展示了一元 RPC 定义、客户端超时调用与 `status.FromError` 解析，以及服务端统一耗时日志拦截器的标准写法（配合生成后的 `ticketsv1` 包使用）：

```protobuf api/proto/tickets/v1/tickets.proto
syntax = "proto3";
package tickets.v1;

service Tickets {
  rpc Reserve(ReserveRequest) returns (Receipt);
}

message ReserveRequest {
  int64 event_id = 1;
  string request_id = 2; // 稳定幂等请求号，重发时保持不变
}

message Receipt {
  int64 order_id = 1;
}
```

```go internal/rpc/client_and_interceptor.go
// 1. 客户端：带 300ms 预算调用，并区分参数错误与结果未知的超时
func CallReserve(parent context.Context, cli ticketsv1.TicketsClient) {
	ctx, cancel := context.WithTimeout(parent, 300*time.Millisecond)
	defer cancel()

	resp, err := cli.Reserve(ctx, &ticketsv1.ReserveRequest{EventId: 1, RequestId: "req-7"})
	if err != nil {
		st, _ := status.FromError(err)
		switch st.Code() {
		case codes.DeadlineExceeded:
			log.Printf("timeout: order may already exist, query or retry with req-7: %s", st.Message())
		case codes.InvalidArgument:
			log.Printf("invalid input, stop retry: %s", st.Message())
		default:
			log.Printf("rpc failed code=%s msg=%s", st.Code(), st.Message())
		}
		return
	}
	log.Printf("reserved order_id=%d", resp.OrderId)
}

// 2. 服务端一元拦截器：统一记录方法名、耗时与 gRPC 状态码
func LoggingInterceptor(ctx context.Context, req any, info *grpc.UnaryServerInfo, handler grpc.UnaryHandler) (any, error) {
	start := time.Now()
	resp, err := handler(ctx, req)
	st, _ := status.FromError(err)
	log.Printf("grpc method=%s code=%s latency_ms=%d", info.FullMethod, st.Code(), time.Since(start).Milliseconds())
	return resp, err
}
```

设想客户端设了 `300ms` 截止时间，服务端在 `280ms` 成功提交订单，回包路上耗了 `40ms`：客户端在 `300ms` 就会收到 `DEADLINE_EXCEEDED`，而服务端数据库其实已经提交！只有带上同一个 `request_id = "req-7"` 重新核对，才能避免重复下单。

## 独立练习

1. 如果下游服务 B 收到请求时发现 `ctx` 里携带的 `grpc-timeout` 只剩 `50ms`，它在内部又需要调用服务 C，应该如何传递 Context？如果服务 B 在第 50ms 还没跑完会收到什么？
2. 连续两次发送同一个 `request_id` 的 `Reserve` 请求（第一次已落库但回包丢了），服务端持久化层至少需要建什么唯一约束和保存哪些字段来安全处理第二次请求？

## 参考解答

1. 服务 B 直接把收到的 `ctx`（或基于它 `WithTimeout` 设一个不超过 `50ms` 的更短超时）传给调用服务 C 的客户端即可，gRPC 框架会自动把剩余的更小超时写入去往 C 的 `grpc-timeout` 请求头；到了第 50ms 整个链路的所有 `ctx.Done()` 会联动取消，避免上游已放弃后下游还白占资源。
2. 服务端应在数据库建立 `(user_id, request_id)` 唯一约束，并在同一事务中保存参数摘要和已生成的 `order_id`。第二次请求到来时若身份、请求号和参数摘要完全一致，直接查出原 `order_id` 回放成功；若同一请求号却换了 `event_id` 等参数，则返回 `INVALID_ARGUMENT` 或 `ALREADY_EXISTS` 明确拒绝。

## 官方参考

- [gRPC · Deadlines 超时传播指南](https://grpc.io/docs/guides/deadlines/)
- [gRPC · 官方标准状态码列表](https://grpc.io/docs/guides/status-codes/)
- [gRPC · over HTTP/2 协议传输规范](https://github.com/grpc/grpc/blob/master/doc/PROTOCOL-HTTP2.md)
