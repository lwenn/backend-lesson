---
id: gorm
title: GORM 模型、零值与 SQL 可见性
summary: 把场次库存更新成零时，为什么接口返回成功，数据库里的余票却没变？从生成的 SQL 一直检查到事务提交。
---

## 从模型映射到列：为什么零值会被忽略

GORM 根据 Go 结构体映射表名与列名：例如 `Event` 对应 `events`，`ID` 对应主键 `id`，`AvailableStock` 对应 `available_stock`。但 Go 语言里基础类型都有默认零值（`int` 为 `0`、`string` 为 `""`、`bool` 为 `false`）：当调用方只传 `Title: "Go Live"` 时，未赋值的 `AvailableStock` 同样等于 `0`。

GORM 无法靠一个 `int` 分辨“调用方没传库存”和“调用方明确要把库存改成 0”，因此 `Updates(struct)` 默认**跳过所有零值字段**——这就是把库存设成 `0` 时 `RowsAffected` 正常却没改库的原因。实际开发应按需求选型：

| 传参方式 | 是否更新 `0` / `""` / `false` | 适用场景 |
| --- | --- | --- |
| `Updates(struct)` | 忽略零值 | 仅覆盖非零字段，极易误漏“清零/关闭开关” |
| `Select("AvailableStock").Updates(struct)` | **更新**被选中字段（含零值） | 明确指定本次允许改写的列白名单，兼顾类型安全 |
| `Updates(map[string]any{...})` | **更新** map 中出现的所有键 | 局部更新、动态字段更新或使用 `gorm.Expr` 原子增减 |
| 结构体字段改用指针 `*int` / `*bool` | 非 `nil` 即更新（`*p == 0` 也会更新） | HTTP PATCH 接口区分“未传字段”与“显式传 0” |

此外要注意模型复用陷阱：若拿着刚查出来的 `event`（其 `ID = 7`）直接去更新别的主键条件，GORM 会把非零 `event.ID` 也自动拼进 `WHERE`，导致更新零行。写更新前务必从干净的 `db.Model(&Event{})` 起步，明确写出 `Where`。

## 实验：比较三条更新语句

在独立练习目录执行以下命令。程序仅检查 PostgreSQL 方言生成的 SQL，不连接数据库。为了让演示无需连接，关闭了自动探活和默认写事务，这两项配置只用于本次 DryRun。

```sh
go mod init demo.local/gormlab
go get gorm.io/gorm gorm.io/driver/postgres
```

```go main.go
package main

import (
    "fmt"
    "gorm.io/driver/postgres"
    "gorm.io/gorm"
)

type Event struct {
    ID             int64
    Title          string
    AvailableStock int
}

func main() {
    db, err := gorm.Open(postgres.Open("host=127.0.0.1 dbname=goticket"), &gorm.Config{
        DisableAutomaticPing:   true,
        SkipDefaultTransaction: true,
        DryRun:                 true,
    })
    if err != nil { panic(err) }

    event := Event{Title: "Go Live", AvailableStock: 0}
    query := func() *gorm.DB {
        return db.Model(&Event{}).Where("id = ?", 7)
    }

    for _, res := range []*gorm.DB{
        query().Updates(event),
        query().Select("AvailableStock").Updates(event),
        query().Updates(map[string]any{"available_stock": 0}),
    } {
        if res.Error != nil { panic(res.Error) }
        fmt.Println(res.Statement.SQL.String(), res.Statement.Vars)
    }
}
```

执行 `go run .`。先遮住参数看 `SET` 和 `WHERE`，再按占位符逐一核对 `Vars`：

| 写法 | SET 中出现的列 | 原因 |
| --- | --- | --- |
| `Updates(event)` | `title` | 按结构体更新时默认忽略零值 `AvailableStock` |
| `Select` 再 `Updates` | `available_stock` | 显式选择了字段，零值允许参与 |
| `Updates(map)` | `available_stock` | 映射中显式包含这个键 |

三种写法都会限制到 `id = 7` 的行。若模型包含 `UpdatedAt`，GORM 还会自动补充更新时间。注意 `DryRun` 只验证生成的 SQL 语法与参数绑定，无法验证行是否存在、约束是否通过或实际影响行数。

## 用一个事务处理两次写入

运营后台把库存改成确定值，与并发售票需要截然不同的写法：售票必须让数据库基于当前值原子扣减。下面接续[抢票实战的表结构](#read/2.5)，使用正常连接的 `db`（假定场次已校验存在，`ErrSoldOut` 为业务定义的错误）：

```go 事务片段
err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
    r := tx.Model(&Event{}).
        Where("id = ? AND available_stock > 0", eventID).
        Updates(map[string]any{
            "available_stock": gorm.Expr("available_stock - 1"),
            "version":         gorm.Expr("version + 1"),
            "updated_at":      gorm.Expr("CURRENT_TIMESTAMP"),
        })
    if r.Error != nil { return r.Error }
    if r.RowsAffected != 1 { return ErrSoldOut }

    return tx.Table("orders").Create(map[string]any{
        "user_id": userID, "event_id": eventID,
        "status": "PENDING", "idempotency_key": key,
    }).Error
})
```

回调里所有写入必须使用回调传入的 `tx` 而不是外层 `db`（否则会从连接池另借连接，破坏事务边界），返回任何错误都会自动回滚前面的扣减。注意这里只演示原子性：若要在已售罄时对同一幂等键的重放返回原订单，还需结合[幂等键策略](#read/idempotency)先核对历史记录；使用 `map` 创建记录会跳过模型钩子，且严禁在事务提交前从钩子里发送不可撤回的外部通知。

## 怎样选择数据访问方式

查询以常规 CRUD 模型、筛选和关联加载为主时，使用 GORM 并打开慢 SQL 与条数监控非常高效；若团队倾向 SQL 优先与编译期强类型检查，可用 `sqlc` 生成访问代码；需要 PostgreSQL 专有特性、`COPY` 批量导入或精细连接控制时，直接用 `pgx` 最顺手。工具本身无法消除热点行上的串行写入竞争。

## 独立练习

若两个请求都先读到库存 `1`，各自用 `Updates` 写入 `0`，可以卖出几张？GORM 默认给每次单条写入开启事务能避免这种超卖吗？另外把 DryRun 练习中的 `AvailableStock` 改成 `5`，先预测三条语句的列和参数值再运行验证。

## 参考解答

两个请求仍可能生成两笔订单，因为 GORM 的默认单条写事务并没有覆盖之前的 `SELECT` 读取。必须把下限检查 `available_stock > 0` 放进更新 `WHERE` 条件并核对 `RowsAffected == 1`，同时把订单插入放进同一显式事务。把库存改成 `5` 后，第一条会同时更新 `title` 和 `available_stock`，第二条受 `Select` 限定只写 `available_stock = 5`，第三条依然按 map 写入 `0`。

## 验收清单

- [ ] 执行 DryRun，核对三条语句中列名、参数和主键条件。 <!-- id:gorm-1 -->
- [ ] 修改库存输入后验证显式选择与默认更新的差异。 <!-- id:gorm-2 -->

## 官方参考

- [GORM · 更新操作与零值处理](https://gorm.io/docs/update.html)
- [GORM · 事务管理](https://gorm.io/docs/transactions.html)
- [GORM · 会话配置与 DryRun](https://gorm.io/docs/session.html)
