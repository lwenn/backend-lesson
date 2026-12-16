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

先在空的 Go 模块里保存下面的 api.yaml。生成命令里的 types 负责请求和响应类型，client 负责构造并发出请求。打开生成文件搜索 GetOrder，观察路径参数怎样进入 URL。把参数类型从 integer 改为 string 并去掉 format，再生成一次，比较调用方需要怎样修改。

```yaml api.yaml
openapi: 3.0.3
info: { title: Ticket, version: '1.0' }
paths:
  /orders/{id}:
    get:
      operationId: GetOrder
      parameters:
        - name: id
          in: path
          required: true
          schema: { type: integer, format: int64 }
      responses:
        '200':
          description: Order status
          content:
            application/json:
              schema:
                type: object
                properties:
                  status: { type: string }
```

```sh
# 在含 api.yaml 的工程内运行
go run github.com/oapi-codegen/oapi-codegen/v2/cmd/oapi-codegen@latest -generate types,client -package ticket api.yaml > ticket.gen.go
go mod tidy
go test ./...
```

## 选型与排错

在独立包编译生成物，修改必填字段后检查差异。生成类型不能保证所有请求都执行了校验，仍需中间件或显式验证。不要手改会被覆盖的文件。
