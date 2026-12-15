---
name: database/sql
category: 数据库与缓存
level: 必修
summary: Go 标准数据库连接池与事务接口。
repo: https://github.com/golang/go
docs: https://pkg.go.dev/database/sql
related:
- pool
- '2.4'
- integration
---

## 在 GoTicket 中的职责

sql.DB 管理一组连接。事务绑定其中一条，事务内继续调用 db 查询可能再借一条。若所有连接都被等待者占用，就会出现自我阻塞。

## 引入与验证

随 Go 工具链提供。

```sh
go doc database/sql
```

## 接入片段

```go
// db 为已初始化的 *sql.DB
db.SetMaxOpenConns(10)
db.SetMaxIdleConns(5)
s := db.Stats()
fmt.Println(s.InUse, s.WaitCount, s.WaitDuration)
```

## 选型与排错

连续采样两个时间点看等待增量。调用 Query 后检查错误、关闭 Rows 并读取 Rows.Err。只用 PostgreSQL 且需要原生 COPY 时可选 pgx。
