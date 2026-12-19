---
id: sessions
title: 会话状态与立即注销
summary: 用户在两台设备登录，只想退出其中一台。
---

## 多设备会话表与改密全端失效

使用集中式会话或管理 Refresh Token 时，一个用户往往同时在手机和电脑两端在线。如果只按 `user_id` 存一条会话记录，退出手机就会把电脑也一起踢下线；正确做法是每次登录生成独立行，并借助用户表上的 **`session_version`** 实现改密时全设备一键失效：

```sql 多设备会话表与用户会话世代号设计
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INT NOT NULL DEFAULT 1;

CREATE TABLE user_sessions (
    id              BIGSERIAL PRIMARY KEY,
    user_id         BIGINT NOT NULL REFERENCES users(id),
    token_digest    BYTEA UNIQUE NOT NULL,        -- 仅存 32 字节 SHA-256 摘要，不存明文令牌
    session_version INT NOT NULL,                 -- 登录时拷贝 users.session_version
    device_name     VARCHAR(64) NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_active_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at      TIMESTAMPTZ NOT NULL,         -- 绝对过期上限（防止永久续期）
    revoked_at      TIMESTAMPTZ NULL              -- 单设备退出或踢人时间
);
```

两条生命周期规则互为补充：**空闲超时**限制长时间不操作的老会话，**绝对过期时间**限制哪怕持续活跃也必须定期重新认证；踢出单台设备只需把对应行标上 `revoked_at = NOW()`，而用户修改密码时只需在一个事务里递增 `users.session_version = session_version + 1`，所有携带旧世代号的设备会话在下次校验时就会立刻失效。

## 为什么随机 SessionID 用 SHA-256，而密码必须慢哈希

很多同学会疑惑：“后面密码课说绝对不能用 SHA-256 存密码，为什么这里存会话令牌摘要却用了 SHA-256？”核心区别在于**原始输入的熵值（不可预测性）完全不在一个量级**：

| 对比维度 | 高熵随机 SessionID / Refresh Token | 人类自设密码（Password） |
| --- | --- | --- |
| 信息熵 | 32 字节密码学随机数 = **256 bit**（$2^{256}$ 种可能，宇宙寿命内无法穷举） | 常只有常见词汇、生日、6~12 位字符（极易被字典和 GPU 暴力撞库） |
| 数据库泄露后风险 | 无法从 SHA-256 反推或碰撞出 256 位随机原文 | 若用快速 SHA-256，现代 GPU 每秒可尝试数百亿次瞬间破解 |
| 适用摘要算法 | **快速单向哈希 `SHA-256`**（只需防止 DB 拖库直接看到会话原文即可） | **慢速内存困难哈希 `Argon2id` / `bcrypt`** + 独立随机盐 |

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+），演示生成 256 位高熵随机令牌并计算存储摘要：

```go main.go
package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
)

func main() {
	var rawToken [32]byte
	if _, err := rand.Read(rawToken[:]); err != nil {
		panic(err)
	}
	// 发给客户端的凭证（绝不落库、绝不打日志）
	clientToken := base64.RawURLEncoding.EncodeToString(rawToken[:])
	// 存进数据库或 Redis 的 32 字节摘要（可建 UNIQUE 索引）
	digest := sha256.Sum256(rawToken[:])

	fmt.Printf("raw=%dB client_len=%d digest=%dB\n", len(rawToken), len(clientToken), len(digest))
}
```

服务端收到请求带来的 `clientToken` 后，先用 `base64.RawURLEncoding.DecodeString` 还原出 32 字节原文，算一次 `sha256.Sum256` 再去数据库/Redis 检索 `token_digest`。若应用实例还给会话加了进程内 L1 本地缓存，记住**撤销生效会有最多等于本地 TTL 的延迟窗口**，需要立即生效时应配合 Redis Pub/Sub 广播或直接查集中存储。

## 独立练习

1. 用表结构逻辑推演：用户 7 登录手机端拿到会话 A，再登录桌面端拿到会话 B，现在只执行注销会话 A，随后分别用 A 和 B 查询订单列表会得到什么结果？
2. 如果用户修改了登录密码，如何保证“哪怕攻击者手里还拿着之前偷来的桌面端会话 B”，也能一瞬间全部失效？

## 参考解答

1. 会话 A 因 `revoked_at IS NOT NULL` 在认证中间件直接被拒（返回 `401 Unauthorized`）；会话 B 的记录未受影响且 `session_version` 仍匹配，可以正常查询订单。
2. 改密事务同时将 `users.session_version` 加 1；认证中间件检查会话时额外校验 `session.session_version == user.session_version`（或者改密时直接 `UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`）。绝对不要把令牌原文或数据库摘要打印进访问日志。

## 官方参考

- [OWASP · 会话管理安全备忘录](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- [Go pkg · crypto/rand 密码学随机数](https://pkg.go.dev/crypto/rand)
