---
id: '1.4'
title: 接口协议与通信方式
summary: 掌握 RESTful API 设计规范、内部微服务通信首选 gRPC + Protobuf，以及 SSE 与 WebSocket 的协议选型。
---

## 四大通信协议选型矩阵

服务端对外与对内通信应根据延迟、带宽、方向性选择合适的协议：

| 协议 | 序列化/传输 | 通信方向 | 典型生产场景 |
| --- | --- | --- | --- |
| RESTful HTTP | JSON / HTTP 1.1~3 | 单向请求-响应 | 对外开放 API、常规业务 CRUD 接口 |
| gRPC | Protobuf 二进制 / HTTP/2 | 支持双向流式 | 需要强类型契约和流式通信的内部接口 |
| SSE | 纯文本流 / HTTP | 服务端 → 客户端单推 | 大模型流式输出、实时日志/进度推送（天然支持断线重连） |
| WebSocket | 二进制或文本帧 / TCP | 全双工双向实时 | IM 聊天、协同编辑、高频行情推送 |

## gRPC + Protobuf 强契约定义实战

使用 Protobuf 定义契约，生成 Go 客户端和服务端代码。演进时保留已有字段编号，删除的编号用 reserved 标记。比较 JSON 与 Protobuf 的实际消息大小和编解码耗时。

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
  string idempotency_key = 4; // 幂等键
}

message CreateOrderResponse {
  string order_no = 1;
  int64 total_cents = 2; // 金额统一用“分”整型存储，严禁使用 float/double
}
```

## 容易忽略的细节

- **金额计算铁律**：所有涉及货币金额的字段，接口与数据库均必须使用整型（单位：分）或高精度 Decimal 类型，严禁使用 IEEE 754 浮点数（`float64`）。
- RESTful 接口统一在路径中携带版本号（如 `/api/v1/orders`），遵循“只增不减”原则以兼容旧版客户端。
