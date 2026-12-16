---
name: Testcontainers
category: 测试与可观测性
level: 必修
summary: 在集成测试中创建隔离的真实依赖。
repo: https://github.com/testcontainers/testcontainers-go
docs: https://pkg.go.dev/github.com/testcontainers/testcontainers-go/modules/postgres
related:
- integration
- snapshots
- deadlock
---

## 在 GoTicket 中的职责

按生产主版本启动 PostgreSQL，等待可连接后执行迁移。通过映射端口构造 DSN，不要假定本地 5432 空闲。测试结束后必须清理容器。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/testcontainers/testcontainers-go/modules/postgres
go doc github.com/testcontainers/testcontainers-go/modules/postgres
```

## 接入片段

```go
// 测试需有容器运行环境，导入 postgres、context 及 testcontainers
ctx:=context.Background()
db,err:=postgres.Run(ctx,"postgres:16-alpine",postgres.WithDatabase("demo"),postgres.WithUsername("demo"),postgres.WithPassword("local-only"),postgres.BasicWaitStrategies())
testcontainers.CleanupContainer(t,db)
if err!=nil{t.Fatal(err)}
dsn,err:=db.ConnectionString(ctx,"sslmode=disable")
if err!=nil||dsn==""{t.Fatal("missing test database")}
```

测试进程启动独立的 PostgreSQL 实例，容器内部的 5432 端口通常会映射到宿主机的动态端口。用实例返回的连接信息建立连接，等数据库就绪并执行迁移，再写入一张票并并发预订两次。验收时查询最终库存和订单数，确保两者分别为 0 和 1。

## 选型与排错

在空白环境同时跑两份测试，确认端口互不冲突。数据库启动并不保证业务表存在。若只验证错误分支，可使用 sqlmock 缩短反馈时间。
