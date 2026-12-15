---
name: oapi-codegen
category: Web 与工程化
level: 进阶
summary: 从 OpenAPI 3 契约生成客户端、模型和服务接口。
repo: https://github.com/oapi-codegen/oapi-codegen
docs: https://github.com/oapi-codegen/oapi-codegen#usage
related:
- openapi
- handler-test
---

## 在 GoTicket 中的职责

将场次 ID、创建请求和冲突响应放进同一份接口契约。生成 DTO 后在边界映射到业务对象，保留领域校验和权限判断。

## 最小实验

```sh
# 在含 api.yaml 的工程内运行
go run github.com/oapi-codegen/oapi-codegen/v2/cmd/oapi-codegen@latest -generate types,client -package ticket api.yaml > ticket.gen.go
```

## 选型与排错

在独立包编译生成物，修改必填字段后检查差异。生成类型不能保证所有请求都执行了校验，仍需中间件或显式验证。不要手改会被覆盖的文件。
