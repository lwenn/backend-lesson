---
id: '1.4'
title: 接口协议与通信方式
summary: 系统掌握 RESTful 资源建模规范、HTTP 方法安全与幂等矩阵、四大通信协议决策树，以及 gRPC + Protobuf 强契约定义。
---

## RESTful 规范与 HTTP 方法幂等矩阵

对外暴露业务 API 时，**RESTful HTTP + JSON** 仍是首选，因为浏览器、移动端、第三方回调与运维工具（`curl`）全都能直接交互。规范的 REST 设计把 URL 当作**名词资源**，用 HTTP 方法表达动作：

| HTTP 方法 | 语义与 URL 示例 | 安全性（不改状态） | 幂等性（执行 N 次同效果） | 常见状态码 |
| --- | --- | --- | --- | --- |
| `GET` | `GET /api/v1/orders/42`（查询） | 是 | 是 | `200` / `404` |
| `POST` | `POST /api/v1/orders`（创建资源） | 否 | **默认否**（需配幂等键） | `201` + `Location` / `409` |
| `PUT` | `PUT /api/v1/events/1`（全量替换） | 否 | 是 | `200` / `204` |
| `PATCH` | `PATCH /api/v1/events/1`（局部更新） | 否 | 视实现而定 | `200` / `400` |
| `DELETE` | `DELETE /api/v1/orders/42`（删除） | 否 | 是 | `204` / `404` |

注意两个关键原则：
1. **金额计算铁律**：所有金额字段（如 `price_cents`、`total_cents`）在接口 JSON、Protobuf 与数据库中一律使用**整型（单位：分）**或高精度 Decimal，严禁使用 `float64` 避免浮点精度丢失。
2. **版本演进**：本项目约定在路径中带主版本（`/api/v1/...`）；向现有接口新增可选响应字段通常向后兼容，绝不可破坏已有字段的类型或语义。

## 四大通信协议选型矩阵与决策树

不同交互场景对延迟、通信方向和类型校验要求不同，可以按下面的决策矩阵选型：

| 协议 | 序列化 / 传输层 | 通信方向 | 典型生产场景 | 后续深入课程 |
| --- | --- | --- | --- | --- |
| RESTful HTTP | JSON / HTTP 1.1~3 | 客户端发起请求-响应 | 对外开放 API、前端常规 CRUD | 模块 3 Web 框架 |
| gRPC | Protobuf 二进制 / HTTP/2 | 请求-响应、支持双向流 | 内部微服务间强类型高吞吐调用 | [14-protobuf](#read/protobuf)、[15-grpc](#read/grpc) |
| SSE | 纯文本流 / HTTP | 服务端 → 客户端单向推送 | 订单出票通知、大模型打字机流输出 | [13-sse](#read/sse) |
| WebSocket | 二进制或文本帧 / TCP | 全双工双向实时推送 | 抢票排队实时看板、IM 聊天室 | [WebSocket 网关](#read/5.3) |

```text 一分钟协议选择决策树
需要“服务端主动推消息”吗？
  ├── 否 (一问一答) ──▶ 对外/跨语言生态选 REST JSON；内部高性能强契约微服务间选 gRPC
  └── 是 (长连接推送) ──▶ 只从服务端单向推选 SSE；需要高频双向交互选 WebSocket
```

## gRPC + Protobuf 强契约定义实战

对于内部服务通信，把接口契约写成 `.proto` 文件并纳入 Git 管理，服务端和客户端各自生成强类型代码，彻底避免手写 JSON 字段拼写错误。第 14、15 课将具体拆解其二进制编码和 RPC 状态码机制。

```protobuf api/proto/order/v1/order.proto
syntax = "proto3";
package order.v1;
option go_package = "goticket/gen/order/v1;orderv1";

service OrderService {
  rpc CreateOrder(CreateOrderRequest) returns (CreateOrderResponse);
}

message CreateOrderRequest {
  int64 user_id = 1;
  int64 sku_id = 2;
  int32 quantity = 3;
  string idempotency_key = 4; // 幂等键：确保超时重试不产生重复订单
}

message CreateOrderResponse {
  string order_no = 1;
  int64 total_cents = 2; // 单位：分
}
```

如果本地安装了 `protoc` 以及 `protoc-gen-go` / `protoc-gen-go-grpc` 插件，只需执行 `protoc --go_out=. --go-grpc_out=. api/proto/order/v1/order.proto` 即可自动生成 Go 结构体和 `OrderServiceClient` / `OrderServiceServer` 接口。你可以拿同一份订单结构用 `proto.Marshal` 和 `json.Marshal` 分别编码，直接观察体积缩小几倍以及编解码零反射的差距。

## 容易忽略的细节

- **强契约不等于业务安全**：`.proto` 类型检查只能保证 `user_id` 是个整数，无法证明当前登录者真的有权代表这个 `user_id` 下单，也无法保证库存充足——鉴权、校验和防重仍须由服务端严格执行。
- 无论 REST 还是 gRPC，**必须给客户端显式区分“参数错误（绝不重试）”与“网络超时/暂不可用（凭原幂等键查证或退避重试）”**。

## 官方参考

- [Protobuf · Proto3 语言指南](https://protobuf.dev/programming-guides/proto3/)
- [gRPC · Go 快速入门与代码生成](https://grpc.io/docs/languages/go/quickstart/)
- [RFC 9110 · HTTP 方法安全性与幂等性定义](https://www.rfc-editor.org/rfc/rfc9110#section-9.2)
