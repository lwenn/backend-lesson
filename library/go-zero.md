---
name: go-zero
category: 微服务与治理
level: 进阶
summary: 用 goctl 从接口描述生成服务骨架。
repo: https://github.com/zeromicro/go-zero
docs: https://go-zero.dev/
related:
- limits
- breaker
- openapi
---

## 在 GoTicket 中的职责

区分描述文件、生成代码和可维护的逻辑层。先跟踪一次请求经过的限流、超时和日志中间件，再决定哪些策略由外层网关统一处理。

## 最小实验

```sh
go install github.com/zeromicro/go-zero/tools/goctl@latest
"$(go env GOPATH)/bin/goctl" api new ticketdemo
cd ticketdemo
go mod tidy
go test ./...
```

## 选型与排错

生成后检查路由、配置和业务目录。重复生成前保持版本可追踪，避免把自定义行为写进覆盖区。排错时核对框架默认超时是否早于业务期限。
