---
name: sqlc
category: 数据库与缓存
level: 进阶
summary: 按 SQL 和表结构生成类型化的 Go 方法。
repo: https://github.com/sqlc-dev/sqlc
docs: https://docs.sqlc.dev/en/latest/
related:
- '2.4'
- migration
- composite
---

## 在 GoTicket 中的职责

维护迁移、查询和 sqlc.yaml。生成器根据命名注释决定返回单行还是列表，静态分析参数类型。生成方法仍需调用者传递正确的事务句柄。

## 最小实验

```sql
-- 在已配置 schema 的查询目录保存，运行 sqlc generate
-- name: FindOrder :one
SELECT id,status FROM orders WHERE user_id=$1 AND id=$2;
```

`:one` 告诉生成器调用方需要一行结果。用用户 7 查询属于自己的订单 42，再换用户 8 查询同一订单。第二次应走无记录分支，因为两个条件必须一起满足。要保证查询最多命中一行，还需要表的主键或唯一约束，生成指令本身没有这种约束力。

## 选型与排错

安装 CLI 后先运行 sqlc compile，再生成并编译。查询必须带用户条件。动态筛选很多时可保留少量手写 SQL。生成成功也要在真实库检查索引计划。
