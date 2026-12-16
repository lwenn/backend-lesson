---
name: Kitex
category: 微服务与治理
level: 选修
summary: 用 IDL 生成内部 RPC 客户端与服务端。
repo: https://github.com/cloudwego/kitex
docs: https://www.cloudwego.io/docs/kitex/
related:
- grpc
- protobuf
- balancing
---

## 在 GoTicket 中的职责

先确定调用协议、服务名、超时和兼容规则。生成代码负责序列化与传输，服务实现调用独立领域方法，避免业务对象直接绑定框架生命周期。

## 最小实验

先在空目录执行 `go mod init example.com/ticket`。将下方的接口保存为 ticket.thrift。该接口用一个 64 位订单号换取状态字符串。生成后在服务实现中让订单 42 固定返回 PENDING，再用生成的客户端查询它。这个步骤先验证两端能否按相同的参数类型和方法名交换数据。

```thrift ticket.thrift
namespace go ticket

service TicketService {
    string GetOrderStatus(1: i64 orderID)
}
```

```sh
go install github.com/cloudwego/kitex/tool/cmd/kitex@latest
"$(go env GOPATH)/bin/kitex" -version
# 在准备好 ticket.thrift 和对应 Go 模块后
"$(go env GOPATH)/bin/kitex" -module example.com/ticket -service ticket ticket.thrift
```

## 选型与排错

验证生成的客户端能访问本地服务，再引入注册中心。已有 gRPC 生态时先比较互操作、观测与生成工具成本。协议或 IDL 版本不一致时先核对生成物。
