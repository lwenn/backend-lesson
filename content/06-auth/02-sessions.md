---
id: sessions
title: 会话状态与立即注销
summary: 用户在两台设备登录，只想退出其中一台。
---

## 用独立会话标识设备

每次登录生成不可预测的随机标识，服务端只保存其摘要及用户、创建时间、最后活跃时间与撤销时间。空闲期限限制无人使用的窗口，绝对期限避免持续刷新导致永久有效。

用户 7 在手机上登录得到会话 A，在电脑上登录得到 B。两行记录关联同一个 user_id，各有自己的撤销时间。退出手机只更新 A，所有请求在通过认证前都要检查各自记录。若多个实例把会话复制到本地缓存，撤销要等缓存刷新才生效，需把这个窗口计入退出承诺。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"crypto/rand"
	"crypto/sha256"
	"fmt"
)

func main() {
	var token [32]byte
	if _, e := rand.Read(token[:]); e != nil {
		panic(e)
	}
	digest := sha256.Sum256(token[:])
	fmt.Println(len(token), len(digest))
}
```

输出的两个 32 分别表示原始随机值和 SHA-256 摘要的字节数。实际请求携带原始值的安全编码，服务端先还原字节、计算摘要，再查会话。随机值具有很高的不可预测性，可以用快速摘要索引。用户口令的取值分布完全不同，需要专门的慢哈希算法。

## 独立练习

记录两条会话，注销第一条，再分别请求订单列表。如何实现修改密码后全设备失效？

## 参考解答

第一条被拒绝，另一条仍有效。给用户增加会话世代号，登录时绑定当前版本，改密时递增并在认证时比较。缓存版本带来的撤销延迟需要明确上限。令牌原文不要写日志。

## 官方参考

- [cheatsheetseries.owasp.org](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
