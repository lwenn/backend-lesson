---
name: sqlmock
category: 测试与可观测性
level: 选修
summary: 模拟 database/sql 驱动的返回值与失败路径。
repo: https://github.com/DATA-DOG/go-sqlmock
docs: https://pkg.go.dev/github.com/DATA-DOG/go-sqlmock
related:
- '2.4'
- integration
---

## 在 GoTicket 中的职责

为数据库操作安排返回值，验证发生错误后有没有回滚。默认 SQL 匹配使用正则，字面量含特殊字符时要转义或选用等值匹配。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/DATA-DOG/go-sqlmock
go doc github.com/DATA-DOG/go-sqlmock
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"github.com/DATA-DOG/go-sqlmock"
)

func main() {
	db, m, e := sqlmock.New()
	if e != nil {
		panic(e)
	}
	defer db.Close()
	m.ExpectBegin()
	m.ExpectRollback()
	tx, e := db.Begin()
	if e != nil {
		panic(e)
	}
	if e = tx.Rollback(); e != nil {
		panic(e)
	}
	fmt.Println(m.ExpectationsWereMet())
}
```

## 选型与排错

输出 nil 表示期望满足。删去 Rollback 查看未满足的期望。它无法验证真实优化器、约束或并发锁，后者请用临时数据库。
