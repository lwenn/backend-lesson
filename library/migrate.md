---
name: golang-migrate
category: 数据库与缓存
level: 必修
summary: 按版本执行数据库迁移并记录失败状态。
repo: https://github.com/golang-migrate/migrate
docs: https://github.com/golang-migrate/migrate/tree/master/cmd/migrate
related:
- migration
- restore
---

## 在 GoTicket 中的职责

同一版本的 up 与 down 文件成对管理。发布流水线只由一个受控步骤执行迁移，运行时身份不授予 DDL 权限。执行前检查目标库、现有版本和锁预算。

## 最小实验

```sh
# 使用带 postgres 驱动的 migrate CLI，目标仅限空白练习库
migrate create -ext sql -dir migrations -seq add_currency
# 填好 up 与 down 文件后再验证
migrate -path migrations -database "$DEMO_DATABASE_URL" up 1
migrate -path migrations -database "$DEMO_DATABASE_URL" version
```

在刚创建的 up 文件里写 `CREATE TABLE currencies (code text PRIMARY KEY)`，在 down 文件写 `DROP TABLE currencies`，两句末尾都加 SQL 结束符。空库执行一次 up 后，版本应为 1，并能查到 currencies 表。版本表记录了工具的执行进度，单独修改已执行过的文件不会让数据库重新执行。

## 选型与排错

主线 001_init.sql 需先按工具命名规则整理为版本文件。出现 dirty 时核对实际表结构和失败语句，修复后再校准版本。需要 Go 代码迁移可考虑 Goose。
