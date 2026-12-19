---
id: secrets
title: 密钥托管与双版本轮换
summary: 数据库口令更新后，老实例还能查询，新实例全部启动失败。
---

## 应用密钥与数据库口令的托管铁律

后端新手最常踩的安全红线，就是把数据库密码、JWT 私钥、第三方支付密钥直接写死在 `config.yaml` 或 `.env` 里提交进 Git 仓库——哪怕下一个提交删掉了，Git 历史记录也会把明文密钥永远留在代码库里。生产级密钥托管必须遵循三条铁律：

1. **配置与代码彻底分离**：运行时通过环境变量注入、Kubernetes `Secret`（挂载到内存盘 `tmpfs`）或 KMS/Vault 在启动/运行期动态获取，本地开发仅提交不含真实凭据的 `.env.example` 模板；
2. **最小权限隔离**：业务运行账户（`app_v1` / `app_v2`）只授予业务表的 `SELECT, INSERT, UPDATE, DELETE` 及序列 `USAGE` 权限，**绝不给 `DROP TABLE` 或超级管理员权限**；表结构迁移使用独立的 `migrator` 账号；
3. **日志与报错严禁脱敏失败**：应用日志只允许记录“当前加载的密钥版本号（如 `cred_version=v2`）与 `current_user`”，**严禁打印完整数据库连接串 DSN、密码原文或完整 Token**。

## 为什么改密会雪崩：双账户四阶段轮换状态机

很多团队改数据库密码时习惯直接一条 `ALTER USER app PASSWORD 'new_pass';`——结果往往很魔幻：老 Pod 的连接池已经建好了长连接还能勉强跑，但新扩容出来的 Pod、或者老 Pod 里某条空闲连接到期重建握手时，全部因为新旧凭据不匹配报认证失败而雪崩！

原因在于**密码认证只发生在新建 TCP 连接的握手瞬间**，且修改外部 Secret 并不会自动踢掉已建立的连接池长连接。零停机轮换必须执行**双账户四阶段平滑过渡**：

```text 数据库双账户四阶段零停机轮换状态机
[阶段 1: 稳态运行]
  DB 活跃账户: app_v1 (唯一有效)
  Secret 托管: secret/db/v1 ──▶ 连接池长连接正常复用

[阶段 2: 准备新身份 (双账户并存!)]
  DB 创建等价权限新角色: app_v2 (保持 app_v1 100% 有效!)
  Secret 托管写入新版本: secret/db/v2

[阶段 3: 滚动切换与业务探活]
  应用加载 secret/db/v2 ──▶ 新连接/新 Pod 连向 app_v2，执行业务 SQL 探活!
  (万一新账户漏授某个表或序列权限，老账户 app_v1 仍在，随时秒级回滚配置!)

[阶段 4: 排空旧连接并撤销]
  核对全部 Pod、后台 Worker 与定时任务均已切换，且 pg_stat_activity 再无 app_v1 活跃连接
  ──▶ 执行 REVOKE / DROP ROLE app_v1，轮换安全闭环!
```

在 PostgreSQL 侧执行第 2 阶段建新账号与第 4 阶段排空吊销时，推荐按下面标准操作脚本核对，不要遗漏自增序列权限和旧会话检查：

```sql 阶段 2 准备新账户与阶段 4 排空检查撤销 SQL
-- [阶段 2] 创建等价权限新角色 app_v2（建议把共同表权限授予父角色 app_rw 再 INHERIT）
CREATE ROLE app_v2 WITH LOGIN PASSWORD 'strong-random-v2';
GRANT USAGE ON SCHEMA public TO app_v2;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_v2;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_v2;

-- [阶段 4] 确认全集群已无 app_v1 长连接残留后，再收回登录权与权限
SELECT pid, usename, client_addr, state FROM pg_stat_activity WHERE usename = 'app_v1';
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM app_v1;
ALTER ROLE app_v1 NOLOGIN;
```

## Go 连接池策略对比：滚动重启 vs 动态热重载

在第 3 阶段让 Go 服务吃进 `secret/db/v2` 时，工程上通常有两种落地路线：

| 切换策略 | 实现机制 | 优点与适用场景 | 代价与注意事项 |
| --- | --- | --- | --- |
| **策略 A：配置变更触发滚动重启** | 更新 K8s Secret/环境变量版本并触发 Rolling Update；新 Pod 用 `v2` 启动，通过就绪探针后再逐步下线旧 Pod | **实现最简单、无进程内状态残留风险**；适合 90% 的定期轮换场景 | 需等待整批 Pod 滚动重启一轮（数分钟），无法秒级切换 |
| **策略 B：Vault/Agent 驱动动态重载** | 后端定时或监听内存文件变更加载新凭据：在 `pgxpool` 的 `BeforeConnect` 钩子动态注入最新口令（或创建新池原子替换指针并异步 `Close` 排空旧池） | **无需重启容器即可生效**；结合 Vault 动态短期凭据（Dynamic Secrets）安全性最高 | 必须处理并发读写锁、旧连接池延迟排空，避免在途事务被粗暴掐断 |

下面演示 `pgxpool` 如何通过 `BeforeConnect` 钩子在新建立物理连接前注入动态刷新的最新密码，同时用原子方式替换配置（若采用新老池原子替换方案，旧池需延迟等待在途请求结束后再关闭）：

```go internal/db/secret_reload.go
// 1. 进程内原子持有当前最新凭据（由后台配置/Vault 监听器安全刷新）
var currentCred atomic.Pointer[DBCredential]

func NewDynamicPool(ctx context.Context, cfg *pgxpool.Config) (*pgxpool.Pool, error) {
	cfg.BeforeConnect = func(ctx context.Context, connCfg *pgx.ConnConfig) error {
		cred := currentCred.Load()
		connCfg.User = cred.Username
		connCfg.Password = cred.Password // 新建物理连接握手时读取最新口令
		return nil
	}
	return pgxpool.NewWithConfig(ctx, cfg)
}
```

## 探测 SQL 设计：用只读业务探测替代空洞的 `SELECT 1`

很多服务就绪探针和切换后验证只写一句 `SELECT 1`——这只能证明“账号密码能连上数据库”，根本查不出新账号 `app_v2` 漏授了 `orders` 表或 `events` 表权限！上线探活必须执行**只读业务校验**，同时确认当前会话角色与表权限完备：

```sql 切换阶段验证新角色身份与真实业务表读取权限（只读无副作用）
SELECT current_user AS active_role;
SELECT id, status FROM orders WHERE id = -1;
SELECT id, available_stock FROM events LIMIT 1;
```

## 独立练习

1. 切换完成后，为什么执行一次 `SELECT 1` 成功不足以证明新数据库凭据已经真正就绪？
2. 第 3 阶段灰度上线几台新实例后，监控突然报警大量请求报错 `permission denied for table orders`，此时应该如何快速止血？

## 参考解答

1. 首先，如果应用是复用连接池里的老连接执行的 `SELECT 1`，根本没有触发新密码握手；其次即便新建了连接连上 PostgreSQL，`SELECT 1` 不涉及任何 schema 与业务表，完全发现不了新角色漏授 `GRANT USAGE ON SCHEMA`、`GRANT SELECT/INSERT/UPDATE ON ALL TABLES` 或自增序列权限的问题。必须新建连接后执行带 `current_user` 和核心业务表的只读探测 SQL。
2. 因为第 2 阶段依然完整保留着权限正常的旧账户 `app_v1`，只需把应用配置版本直接回退到 `v1` 并回滚发布即可立刻恢复全部业务，然后再在测试验证确认补齐 `app_v2` 的表与序列授权后重新推进，切忌在旧连接排空前贸然删掉 `app_v1`。

## 官方参考

- [OWASP · 密钥与凭据管理备忘录](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)
- [PostgreSQL · 角色权限与最小权限配置](https://www.postgresql.org/docs/current/user-manag.html)
- [Go pkg · pgxpool BeforeConnect 动态连接配置](https://pkg.go.dev/github.com/jackc/pgx/v5/pgxpool)
