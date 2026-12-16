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

生成后先从 .api 文件找一个请求路径，再查对应的路由注册、handler 和 logic。沿调用顺序看参数在哪里解析、返回值在哪里写入响应。`go test ./...` 即使显示没有测试文件，也只说明这些包可以编译。补一个请求用例，才能验证修改逻辑后返回的内容。

## 选型与排错

重复生成前保持版本可追踪，避免把自定义行为写进覆盖区。排错时核对框架默认超时是否早于业务期限。
