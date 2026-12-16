---
name: Goose
category: 数据库与缓存
level: 选修
summary: 在同一迁移文件中管理正向与逆向变更。
repo: https://github.com/pressly/goose
docs: https://pressly.github.io/goose/
related:
- migration
- rollout
---

## 在 GoTicket 中的职责

Goose 识别 Up、Down 指令，默认 SQL 迁移在事务中执行。先在空白练习库测试完整迁移链，再验证从上一版本升级。允许 Go 迁移不代表应在迁移事务里访问外部服务。

## 最小实验

```sql
-- 保存为 00001_probe.sql
-- +goose Up
CREATE TABLE migration_probe(id bigint PRIMARY KEY);
-- +goose Down
DROP TABLE migration_probe;
```

在单独的练习目录保存这个文件，连接空白练习库执行一次 Up。检查 migration_probe 表和迁移版本记录，再执行一次 Up，已登记的版本应当被跳过。Down 会删除整张表，连同后来写入的行一起删除。因此测试回退时还要检查数据会发生什么变化。

## 选型与排错

安装 goose CLI，在独立临时库执行 goose postgres "$DEMO_DATABASE_URL" up。回退删除表也会丢数据。与 migrate 二选一维护版本历史，避免两个工具各自判定进度。
