---
name: pgx 与 pgxpool
category: 数据库与缓存
level: 必修
summary: 原生 PostgreSQL 驱动、连接池和批量写入。
repo: https://github.com/jackc/pgx
docs: https://pkg.go.dev/github.com/jackc/pgx/v5/pgxpool
related:
- pool
- '2.5'
- snapshots
---

## 在 GoTicket 中的职责

用一个应用级池处理并发查询，单条连接不能交由多个请求同时使用。创建池后 Ping 验证真实连通性。临时表或会话级设置要明确绑定同一连接。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/jackc/pgx/v5/pgxpool
go doc github.com/jackc/pgx/v5/pgxpool
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"context"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"time"
)

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	p, err := pgxpool.New(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		panic(err)
	}
	defer p.Close()
	fmt.Println(p.Ping(ctx))
}
```

为本机练习数据库设置 DATABASE_URL，成功时最后一行会打印 `<nil>`。新建连接池时未必已经和数据库完成握手，Ping 才会借用一条连接确认可以通信。若 Ping 成功而查订单失败，接下来用相同账号核对数据库名、表所在的 schema 和读取权限。

## 选型与排错

连接池满时观察 AcquiredConns 和 AcquireDuration。短查询用 pool.QueryRow，显式 Acquire 后必须 Release。
