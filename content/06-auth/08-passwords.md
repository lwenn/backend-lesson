---
id: passwords
title: 密码存储与成本升级
summary: 已有用户的密码哈希参数需要升级，怎样避免要求全员同时改密？
---

## 为什么必须用内存困难算法：抗 GPU/ASIC 硬件破解

很多新手以为存密码只要加上随机盐（Salt）算一次 `SHA-256` 就安全了。错！如果某天数据库拖库泄露，攻击者手里有整张 `users` 表，现代一张消费级显卡每秒就能暴力尝试**百亿次** `SHA-256` 计算，哪怕加了盐，8 位常见组合密码几分钟内也会被逐个撞破！

要真正挡住离线暴力破解，密码哈希算法必须满足两个条件：**计算刻意变慢**，且**极其耗费内存（Memory-Hard）**。GPU 和专用矿机 ASIC 虽然拥有成千上万个算术单元（ALU）擅长高速并行算 `SHA-256`，但每个核心本地高速内存极其昂贵且容量极小。如果单次密码哈希强制要求独占 `64 MiB` 内存随机读写，显卡想同时并发几千路猜密就会瞬间被显存带宽和容量卡死，并行优势荡然无存。

目前业界首推 **Argon2id**（RFC 9106）：它把不依赖密码路径的 Argon2i（防缓存侧信道定时攻击）和依赖数据的 Argon2d（最大化抗 GPU/ASIC 算力权衡）结合在一起，核心由三个成本参数控制：

- **`memory`（`m`）**：单次计算占用的工作区内存（单位 KiB，例如 `65536` 即 **64 MiB**，这是抗 GPU 最关键的防线）；
- **`iterations`（`t`）**：对整块工作内存迭代遍历的轮数（例如 `t=2` 或 `t=3`），用于线性微调单次验证耗时（建议调校到本机耗时 `100~300ms`）；
- **`parallelism`（`p`）**：单次计算内部可使用的并行线程/通道数（例如 `p=1` 或 `p=4`，在多并发 Web 服务里常设 `p=1` 避免抢占核心）。

## PHC 自包含格式与登录时透明升级流程

当年用 `bcrypt (Cost=10)` 存下的百万用户密码哈希，随着硬件贬值需要升级成更强的 `Argon2id`。因为哈希单向不可逆，服务端不可能从旧哈希算出新哈希——唯一能拿到明文密码的瞬间，就是**用户正常登录成功的那一秒**。

实现平滑升级的前提是数据库里的 `password_hash` 采用 **PHC 标准字符串格式**，把算法、版本、参数和随机盐全编码进同一段字符串里，无需为每种算法单开字段：

```text PHC 标准密码哈希自包含格式解剖
$argon2id$v=19$m=65536,t=3,p=1$c29tZXNhbHQxMjM0NTY$RdescudvJCsgt3ub+b+dWRWJTmaaJObG
└───┬───┘ └─┬─┘ └──────┬──────┘ └────────┬────────┘ └──────────────┬───────────────┘
 算法标识  版本    计算成本参数       Base64 独立随机盐            Base64 最终哈希摘要
```

有了这种自包含格式，登录时按以下流程就能无感完成全员安全参数升级：

```text 登录时透明升级密码哈希流程图
用户输入邮箱与明文密码 P
  │
  ▼
查库获取 (password_hash, hash_version)
  │
  ▼
按存储字符串自带的旧算法/旧参数校验 P (如老账号走 bcrypt Cost=10，新账号走 Argon2id)
  ├── 不匹配 ──▶ 返回 401 登录失败
  └── 匹配!  ──▶ 比对字符串参数是否低于当前安全基线 (例如仍是 bcrypt 或 m < 65536)
                   ├── 已达标 ──▶ 直接签发会话返回成功
                   └── 需升级 ──▶ 用最新 Argon2id 参数重算 newHash
                                  执行乐观锁条件更新防并发覆盖改密:
                                  UPDATE users SET password_hash=$1, hash_version=hash_version+1
                                  WHERE id=$2 AND hash_version=$3
```

在 Go 中实现 Argon2id 校验时，一定要注意**用存储在 PHC 字符串里的参数去重算**，并使用恒定时间比较函数 `subtle.ConstantTimeCompare`（防止侧信道时序分析泄露字节匹配位置）：

```go internal/auth/password_argon2.go
func VerifyArgon2id(password string, salt, expectedHash []byte, m, t uint32, p uint8) bool {
	computed := argon2.IDKey([]byte(password), salt, t, m, p, uint32(len(expectedHash)))
	return subtle.ConstantTimeCompare(computed, expectedHash) == 1
}
```

对于几年都不曾登录一次的沉默老账号，保留旧格式校验兼容能力直到其下次登录或触发“忘记密码重置”即可，不要强制清退或破坏性迁移。

## 高并发登录保护：内存信号量与限流预算

`Argon2id` 的 `64 MiB` 内存门槛是把双刃剑：平时保护密码，遭遇突发恶意撞库时，如果不加并发保护，大量并发登录请求会把自己的 API 容器瞬间打到 **OOM Kill（内存溢出强杀）**，连带拖死同进程的正常购票交易！

以一台限制了 **`1 GiB`（1024 MiB）** 内存的 Go 容器为例，部署前必须在压测环境核算并发预算：

| 资源分配项 | 占用估算 | 工程控制策略 |
| --- | --- | --- |
| Go 运行时、连接池与正常 HTTP 流量缓冲 | `384 MiB` | 为购票、查单接口保留底座内存不被饿死 |
| 剩余可用于密码哈希的峰值预算 | `640 MiB` | `1024 - 384 = 640 MiB` |
| 单次 Argon2id 校验工作区（`m=64MiB`） | `64 MiB` | `640 / 64 = 10` 路理论极限（毫无 GC 波动余量） |
| **生产安全并发上限（进程内信号量）** | **4 ~ 6 路并发** | 用有缓冲 `chan struct{}` 做信号量限制同时校验数，排队超时立刻返回 `429` |

同时，在进入昂贵的 `Argon2id` 算力之前，务必先经过两道轻量拦截：**按 IP 与账号维度的速率限制（Rate Limiting）** 和基础格式校验，把高频撞库流量挡在哈希计算之外（甚至可以将认证服务拆成独立 Pod 池，与核心抢票交易进程物理隔离）。

## 独立练习

1. 一台内存上限 `1 GiB` 的服务容器，把 `Argon2id` 的 `memory` 设为 `64 MiB`，能否放心地把登录并发度放开到 20 路？
2. 用户一边在设备 A 登录触发透明哈希升级（耗时 180ms），同一秒又在设备 B 点了“修改密码”，怎么防止设备 A 算完老密码的新哈希后把设备 B 刚改好的新密码覆盖掉？

## 参考解答

1. 不能。扣除 Go 运行时、依赖库和正常请求缓冲后可用内存远小于 `1 GiB`，20 路并发仅哈希工作区就要 `1280 MiB`，会立刻触发 OOM Kill。应使用进程内并发信号量（如最多 4~6 路并行哈希 + 短超时快速失败返回 `429/503`），配合前置限流并把登录认证与核心交易服务隔离部署。
2. 透明升级写回数据库时必须带上版本号或旧哈希的乐观锁条件：`WHERE id = $2 AND hash_version = $3`（或 `AND password_hash = $oldHash`）。若设备 B 抢先改密推进了 `hash_version`，设备 A 的升级语句只会影响 `0` 行从而安全放弃写回，绝不覆盖用户的新密码。

## 官方参考

- [OWASP · 口令存储安全备忘录](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [IETF · Argon2 算法规范 RFC 9106](https://www.rfc-editor.org/rfc/rfc9106)
- [Go pkg · golang.org/x/crypto/argon2 实现](https://pkg.go.dev/golang.org/x/crypto/argon2)
