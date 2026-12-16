---
id: integration
title: 数据库集成测试与隔离
summary: 单测通过，生产却在第二次插入幂等键时返回内部错误。
---

## 用真实约束检验错误处理

在测试容器运行生产相同主版本的 PostgreSQL，等待能执行 SQL，再运行迁移。每个测试独立 schema 或独立库，清理使用测试生命周期钩子。

若用内存 map 模拟数据库，重复写入可能只是覆盖原值，真实 PostgreSQL 却会中止当前事务。集成测试要同时验证错误的类别、事务还能否继续使用，以及最初写入的数据是否保留。为每轮测试准备独立用户与场次，可以避免上一轮结果改变本轮判断。

## 准备与目标

在全新练习库运行[初始化脚本](#read/2.5)，确认用户和场次 1 已存在。在同一 psql 会话逐条执行下面的语句。第二次 INSERT 预期失败，记录 SQLSTATE 后继续执行 ROLLBACK TO。

在交互式 psql 中，出错后立即输入 `\errverbose` 查看上一条错误的详细信息。重复键对应 23505。这里在第一次插入之后设置保存点，只撤销保存点以后的操作，因此回到保存点后仍应查到第一条记录。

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

SAVEPOINT 在第一条有效记录之后建立恢复点。第二条语句违反唯一约束时，随后普通查询会因事务失败被拒绝。退回保存点只撤销它之后的操作，因而仍能读取第一条记录。最后的 ROLLBACK 才会清空整次实验。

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
