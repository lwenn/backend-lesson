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

预期按顺序记录了开始事务和回滚。执行结束时打印 `<nil>` 表示驱动收到了约定的调用。试着将 Rollback 改成 Commit，模拟驱动会报告收到了预期以外的调用。把这个测试用于实际仓库方法时，可以让第二条写入返回错误，检查业务代码能否走到回滚分支。

## 选型与排错

模拟驱动无法验证真实优化器、约束或并发锁，后者请用临时数据库。
