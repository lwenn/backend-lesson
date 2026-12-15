---
name: Swaggo
category: Web 与工程化
level: 进阶
summary: 从 Go 注释生成 Swagger 2.0 文档。
repo: https://github.com/swaggo/swag
docs: https://github.com/swaggo/swag#declarative-comments-format
related:
- openapi
- gin-router
---

## 在 GoTicket 中的职责

在入口声明 API 标题和版本，在处理器上声明路由、请求参数和可能的响应。生成器分析源码及类型，不能推断真实业务分支。

## 最小实验

```sh
go install github.com/swaggo/swag/cmd/swag@latest
"$(go env GOPATH)/bin/swag" init -g cmd/api/main.go -o docs
```

## 选型与排错

检查生成文件是否包含 201、409 和幂等键。处理器没有标注时文档可能缺少路径。项目需要从 OpenAPI 3 契约反向生成代码时可改用 oapi-codegen，CI 中锁定工具版本。
