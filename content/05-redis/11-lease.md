---
id: lease
title: 锁过期与 fencing token
summary: 后台任务暂停超过租约期限，恢复后还会继续写吗？
---

## 租约不会终止进程

A 获得令牌 31 后停顿，租约过期，B 获得 32 并写入。A 恢复时仍认为自己持锁。随机标识只能防止误删别人的锁，无法阻止旧写入。

## 动手验证

```sql
-- 目标表需保存每个场次已接受的最大令牌
UPDATE schedule SET plan=$1,last_token=$2
WHERE event_id=$3 AND last_token<$2;
```

## 独立练习

B 已用 32 写入，A 带 31 到达时影响几行？如果令牌从异步复制后丢失的计数器发放会怎样？

## 参考解答

旧请求更新零行。令牌必须单调且由目标资源强制校验。回退的计数器破坏假设，外部资源不支持校验时优先使用其幂等操作或在数据库内串行化。

## 官方参考

- [redis.io](https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/)
