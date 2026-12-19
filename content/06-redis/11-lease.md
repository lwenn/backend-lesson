---
id: lease
title: 锁过期与 fencing token
summary: 后台任务暂停超过租约期限，恢复后还会继续写吗？
---

## 租约不会终止进程：Fencing Token 完整时序图

上一课我们用 `token` 配合 Lua 脚本防止了“误删别人的锁”，但它依然防不住一个更隐蔽的分布式灾难：**进程长暂停导致锁过期后，两个写入者同时操作下游数据库！**

假设节点 A 拿到分布式锁准备更新某场次的排期，刚查完数据准备写库，JVM/Go 突然遭遇漫长的 GC STW 停顿（或宿主机 CPU 饥饿冻结）超过锁的 TTL，紧接着节点 B 拿到新锁写入完成，随后 A 恢复苏醒并毫无察觉地继续执行写库，直接覆盖 B 的最新结果：

```text 锁过期引发双写冲突，以及 Fencing Token 拦截时序图
时刻  节点 A (持有锁)              锁服务 (递增发号)         节点 B              下游数据库 (记录 last_token=30)
t1    申请锁 ──▶ 获取 token=31
t2    [遭遇长时间 GC STW 停顿! 锁 TTL 自动过期!]
t3                                 授予锁 token=32 ───────▶ B 获锁成功
t4                                                          写入 SQL (token=32) ─▶ 检查 30 < 32 通过! last_token=32
t5    [A 从停顿中恢复! 仍以为自己持锁]
t6    携带旧 token=31 写入 SQL ──────────────────────────────────────────────────▶ 检查 32 < 31 为假! 拒绝写入 (0 行)!
```

核心教训在于：**发锁方（Redis）无法强制杀死远端的旧客户端进程**，只有真正保存状态的下游资源（PostgreSQL / 存储服务）在写入瞬间把关，才能绝对守住安全边界。每次授予锁时必须发出一个**严格单调递增的 Fencing Token（栅栏令牌）**，并让目标表在条件更新里校验该令牌是否比自己历史接受过的最大令牌更大。

## 动手验证

在 PostgreSQL 会话中用临时表演练 Fencing Token 拦截旧请求的效果：

```sql 验证 Fencing Token 拦截过期旧租约写入
CREATE TEMP TABLE demo_schedule (
    event_id   INT PRIMARY KEY,
    plan       TEXT NOT NULL,
    last_token BIGINT NOT NULL DEFAULT 0
);
INSERT INTO demo_schedule VALUES (7, 'init', 30);

-- 1. 节点 B 带着新令牌 32 先到：30 < 32 成立，更新 1 行
UPDATE demo_schedule
SET plan = 'plan-B', last_token = 32
WHERE event_id = 7 AND last_token < 32;

-- 2. 节点 A 苏醒后带着旧令牌 31 晚到：32 < 31 不成立，更新 0 行！
UPDATE demo_schedule
SET plan = 'plan-A', last_token = 31
WHERE event_id = 7 AND last_token < 31;

SELECT * FROM demo_schedule;
```

查看最终结果，`plan` 依然稳稳停留在 `plan-B`，`last_token` 为 `32`。注意条件写的是严格小于 `last_token < $token`，意味着同一个令牌只能执行一次写入；如果单个租约周期内确实需要提交多条语句，则应将该租约绑定到同一个数据库事务或设计独立的单次递增操作号。

## 独立练习

1. 上述实验中，B 用 `32` 写入之后，A 带 `31` 到达时影响几行？
2. 如果负责发放 Fencing Token 的发号器使用了“单机 Redis 异步主从复制”，主节点崩溃切换后计数器从 `32` 回退到了 `30`，会破坏什么假设？

## 参考解答

1. 影响 `0` 行，A 的过期写入被存储层直接拒绝。
2. 破坏了令牌必须全局单调递增的核心假设！如果新主节点再次发出 `31` 或 `32`，虽然现有记录是 `32` 能拦住小于等于它的值，但对于其他尚未写到 `32` 的行或重新碰撞都会失去互斥保护。因此真正严格的 Fencing Token 应由支持持久化共识的组件（如数据库序列 `SEQUENCE`、`etcd` 租约 Revision、ZooKeeper zxid）生成；若外部第三方接口本身不支持校验令牌，则应依赖其幂等键或在自己库内完成事务串行化。

## 官方参考

- [Redis · 分布式锁与 Fencing Token 设计讨论](https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/)
- [PostgreSQL · 序列生成器 SEQUENCE](https://www.postgresql.org/docs/current/sql-createsequence.html)
