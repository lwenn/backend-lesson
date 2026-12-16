---
name: GORM
category: 数据库与缓存
level: 必修
summary: 用模型、条件及关联预加载组织常规 CRUD。
repo: https://github.com/go-gorm/gorm
docs: https://pkg.go.dev/gorm.io/gorm
related:
- gorm
- n-plus-one
- migration
---

## 在 GoTicket 中的职责

把列名和主键映射到结构体，Scopes 组合查询，Preload 分批加载关联。用显式 Transaction 包住扣票与写单，在回调内只使用 tx。Hooks 可能改变写入流程，关键库存条件应可从 SQL 看见。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get gorm.io/gorm
go doc gorm.io/gorm
```

## 接入片段

```go
// db 为使用 PostgreSQL 驱动初始化的 *gorm.DB
q := db.WithContext(ctx).Table("events").Where("id = ? AND available_stock > 0", id)
res := q.UpdateColumn("available_stock", gorm.Expr("available_stock - 1"))
if res.Error != nil { return res.Error }
if res.RowsAffected != 1 { return ErrSoldOut }
```

假设只剩一张票，两个买家几乎同时提交订单。第一个更新把库存从 1 减为 0 并提交。在 PostgreSQL 默认隔离级别下，第二个更新等到行锁释放后会重新检查库存条件，这时影响行数为 0。SQL 执行可以没有错误，业务仍需把这次结果当作未预订成功处理。

## 选型与排错

UpdateColumn 跳过钩子和自动更新时间。此段只演示扣库存，需与订单创建处于同一事务。先用 DryRun 检查 WHERE，再测试并发。复杂报表可选 sqlc，生产迁移宜用显式版本脚本。
