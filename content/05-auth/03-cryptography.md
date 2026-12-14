---
id: '4.3'
title: 密码学与安全防线
summary: 实战 Argon2/bcrypt 加盐慢哈希防彩虹表，以及 SQL 注入、CSRF、SSRF 防御与敏感日志脱敏。
---

## 口令哈希与参数选择

口令使用专门的慢哈希函数。优先考虑 Argon2id，为每个口令使用独立的随机盐并保存参数。下面展示兼容 bcrypt 的写法，需要处理 72 字节输入上限与生成错误，成本按机器压测调整。

```go internal/security/password.go
package security

import "golang.org/x/crypto/bcrypt"

// HashPassword 使用 bcrypt 自动加盐哈希，Cost=12 兼顾安全与性能
func HashPassword(plain string) (string, error) {
	bytes, err := bcrypt.GenerateFromPassword([]byte(plain), 12)
	return string(bytes), err
}

func VerifyPassword(plain, hashed string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hashed), []byte(plain)) == nil
}
```

## 常见服务端攻击防线

用参数化 SQL 绑定数据，用允许列表限制动态列名。Cookie 会话的写请求要防 CSRF，可结合 SameSite 与 CSRF Token。请求外部地址时限制协议、目标和重定向，校验实际连接地址并限制出站网络。日志只记录必要元数据。

## 容易忽略的细节

- 不要在代码库中提交任何 `.env` 文件或硬编码密钥；生产密钥应通过 KMS / Vault / K8s Secret 注入。

## 官方参考

- [OWASP · 口令存储](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [OWASP · 授权](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
