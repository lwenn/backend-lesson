---
id: '4.3'
title: 密码学与安全防线
summary: 实战 Argon2id/bcrypt 加盐慢哈希防彩虹表，以及 SQL 注入、CSRF、SSRF 防御与敏感日志脱敏。
---

## 为什么不能用 MD5 / SHA-256 存密码：加盐、bcrypt 与 Argon2id

用户密码绝不能明文落库，也不能直接用 `MD5` 或 `SHA-256` 这类通用快速哈希存储：

1. **计算太快**：通用哈希专门为高速校验设计，现代显卡集群每秒可以算几百亿次 SHA-256，普通 8 位密码几分钟内就会被暴力穷举；
2. **撞库与彩虹表**：不同用户常设相同密码（如 `123456`），若不加盐，数据库里一模一样的哈希值一眼就能看穿并批量破解。

因此必须使用**带独立随机盐（Salt）的慢速口令哈希函数**。工程上最核心的两个选择是 **`Argon2id`**（OWASP 首选）与 **`bcrypt`**：

| 算法 | 核心抗暴力机制 | 关键特性与参数说明 |
| --- | --- | --- |
| **Argon2id**（首选） | **内存困难（Memory-Hard）+ CPU 耗时**，同时抵御 GPU/ASIC 并行破解与侧信道攻击 | Go 标准扩展库 `golang.org/x/crypto/argon2` 调用 `IDKey(pwd, salt, time, memory, threads, keyLen)`，典型起点：`time=2`、`memory=64*1024`（64 MiB）、`threads=4`、`keyLen=32`，需将随机 16 字节盐与参数一起编成 PHC 字符串存库 |
| **bcrypt**（经典兼容） | 通过可调成本因子 `Cost`（指数级迭代轮数，如 `Cost=12`）消耗 CPU | 自动生成并内置 16 字节盐；注意 **72 字节截断限制**（超长密码超出部分会被静默忽略），且抗 ASIC 能力弱于 Argon2id |

下面分别展示 Argon2id 与 bcrypt 的 Go 实现（真实保存与比对务必使用标准库 `crypto/subtle.ConstantTimeCompare` 防时序侧信道）：

```go internal/security/password.go
package security

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"fmt"

	"golang.org/x/crypto/argon2"
	"golang.org/x/crypto/bcrypt"
)

// HashPasswordArgon2id 使用推荐内存困难算法（16B 随机盐 + 64MiB 内存）
func HashPasswordArgon2id(plain string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	// 参数: time=2, memory=64MiB(65536 KiB), threads=4, keyLen=32
	hash := argon2.IDKey([]byte(plain), salt, 2, 64*1024, 4, 32)
	return fmt.Sprintf("$argon2id$v=19$m=65536,t=2,p=4$%s$%s",
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(hash),
	), nil
}

func VerifyArgon2id(plain string, salt, expectedHash []byte) bool {
	got := argon2.IDKey([]byte(plain), salt, 2, 64*1024, 4, 32)
	return subtle.ConstantTimeCompare(got, expectedHash) == 1
}

// HashPasswordBcrypt 兼容老系统（注意输入超过 72 字节应先校验拒绝或预哈希）
func HashPasswordBcrypt(plain string) (string, error) {
	if len(plain) > 72 {
		return "", fmt.Errorf("password exceeds bcrypt 72-byte limit")
	}
	bytes, err := bcrypt.GenerateFromPassword([]byte(plain), 12)
	return string(bytes), err
}
```

## 常见服务端攻击正反防线对比

把安全检查落到请求进入、外部请求和日志输出的每一道边界，逐一用正反写法对照：

| 攻击类型 | 危险写法（漏洞现场） | 安全写法（防御底线） |
| --- | --- | --- |
| **SQL 注入** | `db.Query("SELECT * FROM orders WHERE status='" + s + "'")`，以及直接拼接 `ORDER BY ` + `sortCol` | 1）值一律用占位符参数绑定 `$1`；2）不能参数化的动态列名/排序方向必须走**白名单映射表** `allowedSort[col]` |
| **CSRF（跨站请求伪造）** | 仅靠浏览器自动携带 Cookie 就执行 `POST /orders/cancel` | Cookie 设 `SameSite=Lax` + 写操作校验 `Origin` 与会话绑定的防伪 `CSRF Token` |
| **SSRF（服务端请求伪造）** | 业务允许用户传回调 URL，直接 `http.Get(userURL)`，攻击者传入 `http://169.254.169.254/latest/meta-data/` 盗取云主机临时密钥 | 限制仅 `https` 协议与域名白名单；在底层 `net.Dialer.Control` **按解析后的真实 IP** 拦截私有/回环/链路本地网段（如 `169.254.0.0/16`、`127.0.0.0/8`、`10.0.0.0/8`），并禁用自动跟随 302 重定向 |
| **敏感日志泄露** | 中间件打印全量 HTTP Header 和请求体 JSON | 结构化日志白名单记录字段，`Authorization`、Cookie、`password`、`token` 全部剔除或打码脱敏 |

下面给出 SSRF 与 SQL 白名单映射的 Go 防护关键片段：

```go internal/security/guard.go
package security

import (
	"errors"
	"net"
	"net/http"
	"syscall"
	"time"
)

// 1. SQL 动态排序字段白名单映射（绝不直接拼接用户输入）
var orderSortWhitelist = map[string]string{
	"newest": "created_at DESC, id DESC",
	"oldest": "created_at ASC, id ASC",
}

// 2. 防 SSRF 安全 HTTP 客户端：拨号前校验证明非内网/云元数据 IP，且禁用重定向绕过
func NewSafeHTTPClient() *http.Client {
	dialer := &net.Dialer{
		Timeout: 3 * time.Second,
		Control: func(network, address string, c syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return err
			}
			ip := net.ParseIP(host)
			if ip == nil || ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() {
				return errors.New("blocked internal or metadata ip address")
			}
			return nil
		},
	}
	return &http.Client{
		Timeout:   5 * time.Second,
		Transport: &http.Transport{DialContext: dialer.DialContext},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse // 禁止自动跟踪 302 跳转向内网
		},
	}
}
```

在 `Control` 阶段直接检查最终建立连接的真实 IP，可以同时堵住 DNS 重绑定（DNS Rebinding）与八进制/十六进制 IP 变形绕过。

## 容易忽略的细节与练习

- 仓库中的示例配置文件只保留变量名和无效占位值，禁止将真实数据库密码或 JWT 密钥提交进 Git 历史。一旦发现密钥曾误提交进代码库，仅仅删掉当前文件重新 Commit 是无效的，必须**立即轮换或吊销旧凭据**并确认旧值失效。
- **思考练习**：为什么只用 `url.Parse(rawURL)` 判断主机名不是 `127.0.0.1` 或 `localhost`，依然防不住针对云元数据地址 `169.254.169.254` 的 SSRF 攻击？

## 官方参考

- [OWASP · 口令存储安全备忘录](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [OWASP · 服务端请求伪造 (SSRF) 防护](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
- [Go pkg · golang.org/x/crypto/argon2](https://pkg.go.dev/golang.org/x/crypto/argon2)
