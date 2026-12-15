---
name: Kratos
category: 微服务与治理
level: 进阶
summary: 用统一工程结构承载 HTTP 与 gRPC 服务。
repo: https://github.com/go-kratos/kratos
docs: https://go-kratos.dev/docs/
related:
- '1.3'
- grpc
- wiring
---

## 在 GoTicket 中的职责

以同一份协议定义生成传输层，业务用例放入 biz，数据访问在 data 层实现。框架提供应用生命周期、中间件和配置接点，业务接口仍应能独立单测。

## 最小实验

```sh
go install github.com/go-kratos/kratos/cmd/kratos/v2@latest
"$(go env GOPATH)/bin/kratos" new ticket-demo
cd ticket-demo
go test ./...
```

## 选型与排错

先检查模板要求的生成工具与 Go 版本，再给一个用例接入两个传输入口。只需要少量 REST 路由时先用 Gin；多服务统一流程的收益超过生成成本时再迁移。
