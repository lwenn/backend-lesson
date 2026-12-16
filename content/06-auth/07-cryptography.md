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

为什么不能把每个用户的输入直接哈希一次后保存？不同用户可能选择相同口令。如果每条记录都有独立的随机盐，同一输入会产生不同的验证记录。盐可以随结果保存。登录时从记录读取盐和参数交给专用库核验，应用不需要也不应能还原原始口令。

## 常见服务端攻击防线

用参数化 SQL 绑定数据，用允许列表限制动态列名。Cookie 会话的写请求要防 CSRF，可结合 SameSite 与 CSRF Token。请求外部地址时限制协议、目标和重定向，校验实际连接地址并限制出站网络。日志只记录必要元数据。

可把检查放在不同边界。解析层限制请求大小与可选字段，业务层核验用户对具体资源的权限，仓储层用参数绑定传入数据。像排序列名这样的 SQL 结构通常不能当作值参数传入，可将少量业务排序选项映射到预先定义的 SQL 表达式。

## 容易忽略的细节

示例配置只保留变量名和无效占位值。让运行进程通过受控的密钥存储读取实际凭据，并限制可读取的身份。若凭据已提交到版本库，删掉当前文件不能使旧凭据失效，应立即撤销或轮换，并确认旧值已无法使用。

## 官方参考

- [OWASP · 口令存储](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [OWASP · 授权](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
