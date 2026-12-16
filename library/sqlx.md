---
name: sqlx
category: 数据库与缓存
level: 进阶
summary: 保留手写 SQL，通过标签映射查询结果。
repo: https://github.com/jmoiron/sqlx
docs: https://pkg.go.dev/github.com/jmoiron/sqlx
related:
- sql-joins
- pool
---

## 在 GoTicket 中的职责

Get 接收单行，Select 把多行放入切片。嵌入 database/sql 的连接管理，不会自动解决慢 SQL。给联表的同名列设置别名。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/jmoiron/sqlx
go doc github.com/jmoiron/sqlx
```

## 接入片段

```go
// db 为 *sqlx.DB，使用 PostgreSQL 驱动
var rows []struct { ID int64 `db:"id"`; Status string `db:"status"` }
err := db.SelectContext(ctx,&rows,"SELECT id,status FROM orders WHERE user_id=$1 ORDER BY id DESC LIMIT 20",uid)
```

查询返回多行时，SelectContext 会逐行按列名查找目标字段，再把填好的结构体追加到切片。将 status 列别名改成 state，保留原来的标签，默认会收到找不到目标字段的错误。若没有匹配的行，通常得到长度为 0 的切片，调用方应先看 err 再检查长度。

## 选型与排错

出现 missing destination name 时核对别名和 db 标签。大导出避免一次 Select 全部行。若想在编译阶段发现类型偏差，可采用 sqlc。
