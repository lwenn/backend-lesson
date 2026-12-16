---
id: '1.4'
title: 接口协议与通信方式
summary: 从下单、查询与通知的交互过程比较 HTTP 资源接口、gRPC、SSE 和 WebSocket。
---

## 四大通信协议选型矩阵

把购票流程分成三次通信。提交订单需要一次可确认的应答，查询进度只要读当前状态，持续接收出票通知则需要长时间保持下行通道。三者可以使用不同接口。先确定谁会主动发消息、连接断开后怎样补回、双方能否同步升级，再比较序列化体积。

REST 是一种资源建模风格。比如 POST /api/v1/orders 创建订单，返回 201 和 Location 指向订单 42。GET /api/v1/orders/42 返回此刻的业务状态。一次 HTTP 交换已经结束，订单仍可以处于 PENDING。

下面列出四种常见组合。REST 接口也可以使用其他表示格式，具体传输版本取决于两端协商。

| 协议 | 序列化/传输 | 通信方向 | 典型生产场景 |
| --- | --- | --- | --- |
| RESTful HTTP | JSON / HTTP 1.1~3 | 请求与响应 | 对外开放 API、常规业务 CRUD 接口 |
| gRPC | Protobuf 二进制 / HTTP/2 | 支持双向流式 | 需要强类型契约和流式通信的内部接口 |
| SSE | 纯文本流 / HTTP | 服务端 → 客户端单推 | 大模型流式输出、实时日志/进度推送（需配合客户端重连和服务端补发） |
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

阅读定义时先找到 service 里的方法、请求和响应类型，再核对每个消息的字段编号。客户端存根负责把调用参数序列化并发送，服务端生成的接口交给业务实现。契约保证双方能解析字段，仍要在服务端验证身份、票数、价格和重复请求。将同一条订单分别编码并记录字节数，比较时排除不同业务字段造成的差异。

## 容易忽略的细节

- **金额计算铁律**：所有涉及货币金额的字段，接口与数据库均必须使用整型（单位：分）或高精度 Decimal 类型，严禁使用 IEEE 754 浮点数（`float64`）。
- 本项目选择在路径中携带版本号（如 `/api/v1/orders`），版本号放在路径中是项目约定。增加字段时还要确认旧客户端如何处理未知字段。
