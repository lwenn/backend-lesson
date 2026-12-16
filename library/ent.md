---
name: Ent
category: 数据库与缓存
level: 选修
summary: 用 Go Schema 描述实体、关系和查询构造器。
repo: https://github.com/ent/ent
docs: https://pkg.go.dev/entgo.io/ent
related:
- domain
- '2.1'
---

## 在 GoTicket 中的职责

从订单字段和关联生成 Go 类型与查询方法。生成后调用方可链式遍历关系。高扇出查询要核对 SQL 数量与结果体积，避免把所有场次和订单装入内存。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get entgo.io/ent
go doc entgo.io/ent
```

## 接入片段

```go
// 在 ent/schema/order.go 的 Order 类型上定义，需导入 ent 和 schema/field
func (Order) Fields() []ent.Field {
    return []ent.Field{field.String("status").Default("PENDING")}
}
```

当创建订单时没有指定状态，生成的创建逻辑会应用 PENDING 默认值。显式传入其他字符串时，单有默认值并不能检查它是否合法。试着限定字段可选值并重新生成代码，比较创建方法的变化。已有数据库中的旧行还需单独检查，修改 Go 定义不会自动改写这些记录。

## 选型与排错

先用 ent 命令初始化 Order，再执行 go generate ./ent。适合模型关系多且愿意维护生成流程的团队。已有复杂 SQL 时先评估迁移及生成物差异。
