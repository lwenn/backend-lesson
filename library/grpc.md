---
name: gRPC-Go
category: 微服务与治理
level: 必修
summary: 用生成的类型化客户端访问内部服务。
repo: https://github.com/grpc/grpc-go
docs: https://pkg.go.dev/google.golang.org/grpc
related:
- grpc
- http-budget
- balancing
---

## 在 GoTicket 中的职责

复用 ClientConn 及其管理的连接和解析器。调用层传递 ctx，每个调用单独设截止时间。身份校验与日志等公共逻辑可放拦截器。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get google.golang.org/grpc
go doc google.golang.org/grpc
```

## 接入片段

```go
// credentials 来自 google.golang.org/grpc/credentials，pb 为生成包
conn,err:=grpc.NewClient("dns:///tickets.internal:443",grpc.WithTransportCredentials(credentials.NewTLS(&tls.Config{MinVersion:tls.VersionTLS12})))
if err!=nil{return err}
defer conn.Close()
client:=pb.NewTicketsClient(conn)
_ = client
```

`NewClient` 创建可复用的客户端连接对象，生成的客户端通过它发起具体方法调用。创建成功时通常还没有建立网络连接。第一次查询订单才可能暴露名称解析、证书校验或服务不可用等错误。为这次调用设置截止时间，记录返回的 gRPC 状态码，服务整体退出时再关闭共享连接。

## 选型与排错

先用有期限的健康 RPC 验证。公共开放接口可保留 HTTP，强类型内部调用再考虑 gRPC。
