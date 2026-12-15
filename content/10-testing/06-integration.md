---
id: integration
title: 数据库集成测试与隔离
summary: 单测通过，生产却在第二次插入幂等键时返回内部错误。
---

## 用真实约束检验错误处理

在测试容器运行生产相同主版本的 PostgreSQL，等待能执行 SQL，再运行迁移。每个测试独立 schema 或独立库，清理使用测试生命周期钩子。

## 准备与目标

在全新练习库运行[初始化脚本](#read/2.5)，确认用户和场次 1 已存在。在同一 psql 会话逐条执行下面的语句。第二次 INSERT 预期失败，记录 SQLSTATE 后继续执行 ROLLBACK TO。

## 动手验证

```sql
-- 在运行过 001 迁移的临时数据库内执行
BEGIN;
INSERT INTO orders(user_id,event_id,status,idempotency_key) VALUES(1,1,'PENDING','case-7');
SAVEPOINT retry;
INSERT INTO orders(user_id,event_id,status,idempotency_key) VALUES(1,1,'PENDING','case-7');
ROLLBACK TO retry;
SELECT count(*) FROM orders WHERE idempotency_key='case-7';
ROLLBACK;
```

## 实验：识别约束错误

第二轮在 ROLLBACK TO 之后、最终回滚之前，以用户 2 沿用相同键插入。新记录应能插入，因为唯一性范围是用户与键的组合。最后在事务外查询，确认没有 case-7 残留。序列号出现空洞属于正常行为，序列取值不会随写事务回滚。

## 独立练习

第二次失败后为什么要先回到保存点？如果 Repository 从池里另取连接，外层测试事务能清理它的写入吗？

## 参考解答

唯一冲突为 23505，事务出错后必须恢复或回滚。计数应为 1。其他连接的独立提交不会随测试事务回滚，应显式隔离测试库并检查清理结果。

## 验收清单

- [ ] 记录唯一冲突错误码，恢复保存点后查询计数。 <!-- id:integration-1 -->
- [ ] 换用户验证键的作用域，回滚后核实无残留。 <!-- id:integration-2 -->

## 官方参考

- [golang.testcontainers.org](https://golang.testcontainers.org/)
