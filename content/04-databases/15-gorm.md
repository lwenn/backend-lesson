---
id: gorm
title: GORM 模型、零值与 SQL 可见性
summary: 把场次库存更新成零时，为什么接口返回成功，数据库里的余票却没变？从生成的 SQL 一直检查到事务提交。
---

## 从模型映射到列

GORM 根据 Go 结构体推断表、主键和列名。默认情况下，Event 对应 events，ID 对应主键 id，AvailableStock 对应 available_stock。已有表常有历史命名，先对照迁移脚本。模型只选取本次操作需要的字段，避免把客户端传入的整个对象直接写回。

假设后台允许编辑标题和余量。一个只有整数类型的请求结构体无法区分“没有提供库存”和“明确传入 0”。若要部分更新，可用 *int 表示可选值，再按权限将允许更新的列装进 map。若还需区分显式 null 和缺失，必须在解码层记录字段是否存在。

先对照 Go 字段、SQL 列和实际业务含义。模型里的 ID 为 7 时，它可能被框架加入更新条件。如果复用上次查询得到的对象来更新另一条记录，旧主键也可能参与过滤，造成更新零行。下面使用新的模型作为查询起点，让 WHERE 的来源更容易核对。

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
    ID int64
    Title string
    AvailableStock int
}

func main() {
    db, err := gorm.Open(postgres.Open("host=127.0.0.1 dbname=goticket"), &gorm.Config{
        DisableAutomaticPing: true,
        SkipDefaultTransaction: true,
        DryRun: true,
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

执行 `go run .`。先遮住参数看 SET 和 WHERE，再按占位符逐一核对 Vars。

| 写法 | SET 中出现的列 | 原因 |
| --- | --- | --- |
| Updates(event) | title | 按结构体更新时默认忽略零值 |
| Select 再 Updates | available_stock | 显式选择了字段，零值允许参与 |
| Updates(map) | available_stock | 映射中包含这个键 |

三种写法都应限制到 id 为 7 的行。若模型包含 UpdatedAt，GORM 还可能自动写时间。DryRun 能验证构造的语句，无法验证行是否存在、约束是否通过或有多少行被更新。

## 用一个事务处理两次写入

运营把余量改成一个确定值与并发售票有不同的约束。售票需要数据库基于当前值扣减。下面接续[抢票实战的表结构](#read/2.5)，使用正常连接的 db。示例假定场次已验证存在，ErrSoldOut 是调用方定义的业务错误。

```go 事务片段
err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
    r := tx.Model(&Event{}).
        Where("id = ? AND available_stock > 0", eventID).
        Updates(map[string]any{
            "available_stock": gorm.Expr("available_stock - 1"),
            "version": gorm.Expr("version + 1"),
            "updated_at": gorm.Expr("CURRENT_TIMESTAMP"),
        })
    if r.Error != nil { return r.Error }
    if r.RowsAffected != 1 { return ErrSoldOut }
    return tx.Table("orders").Create(map[string]any{
        "user_id": userID, "event_id": eventID,
        "status": "PENDING", "idempotency_key": key,
    }).Error
})
```

回调返回错误会回滚两次写入。把插入写成 db.Table 会从连接池申请另一条连接，提交边界就变了。将库存初始化为 2，连续传入同一用户和键，第二次插入若触发唯一约束，回滚后应保留 1 张票和 1 笔订单。

这里只演示原子性。要让已售罄时的重放也成功找回原订单，还要在扣减前按[幂等键](#read/idempotency)查证结果，处理并发抢占与提交结果未知。使用 map 创建记录会跳过模型创建钩子，依赖钩子的业务要显式检查。严禁在提交前从钩子中向外部系统发送不可撤回的通知。

## 怎样选择数据访问方式

查询以常规模型、筛选和关联加载为主时，可以用 GORM 并监测生成的查询次数。若团队以审核 SQL 为中心，可用 sqlc 生成带类型的访问代码。需要 PostgreSQL 专有能力、批量拷贝或精细控制连接时，直接使用 pgx 也很合适。用相同数据和并发度比较查询计划、连接等待及延迟，切换工具无法消除热点行上的串行写入。

## 独立练习

若两个请求都读到 1，各自写入 0，可以卖出几张？ORM 默认给每次写入开启事务能避免吗？把练习中的库存改成 5，预测三条语句的列和值再重新执行。

## 参考解答

两个请求可能生成两单。默认事务没有覆盖之前的读取。带下限的更新让数据库在当前行上判断能否扣减，插入失败还要回滚。改成 5 后第一条会包含标题和库存，第二条只写库存 5，第三条仍按照映射写 0。

## 验收清单

- [ ] 执行 DryRun，核对三条语句中列名、参数和主键条件。 <!-- id:gorm-1 -->
- [ ] 修改库存输入后验证显式选择与默认更新的差异。 <!-- id:gorm-2 -->

## 官方参考

- [GORM 更新语义](https://gorm.io/docs/update.html)
- [GORM 事务](https://gorm.io/docs/transactions.html)
- [GORM 会话与 DryRun](https://gorm.io/docs/session.html)
