---
id: token-policy
title: JWT 验证策略与密钥轮换
summary: 签名正确的令牌为什么仍可能不允许访问票务 API？
---

## JWT 标准声明与验证策略清单

拿到一枚 JWT 并验证签名通过，只说明“某把受信密钥确实签发过这段内容”，绝不代表当前接口应该放行它。验证端必须像海关过检一样逐一核对标准声明（Claims）：

| 声明字段 | 英文全称 | 含义与校验要求 |
| --- | --- | --- |
| `iss` | Issuer | 签发者标识（如 `goticket-auth`），防止别家服务颁发的令牌混入 |
| `sub` | Subject | 令牌代表的主体用户标识（如用户 ID） |
| `aud` | Audience | 目标受众（如 `goticket-orders-api`），防止给报表服务的令牌跨权调订单接口 |
| `exp` | Expiration Time | 过期时间戳，**必须强制存在并校验**（允许少量时钟偏差如 30 秒，严禁永不过期令牌） |
| `nbf` | Not Before | 生效起始时间，在此之前不得提前使用 |
| `iat` | Issued At | 签发时间戳，配合用户“最后改密时间”可判断旧令牌是否作废 |
| `jti` | JWT ID | 令牌唯一编号，用于一次性令牌去重或写入黑名单撤销 |
| `kid` | Key ID | 位于 Header，用于从**本地受控公钥表**中索引对应版本的验签密钥 |

## 四类真实 JWT 高危漏洞与 Go 校验防线

JWT 在生产史上出过的严重安全事故，几乎全是因为校验端**轻信了攻击者可控的输入**或漏校验声明：

1. **`alg: none` 空签名绕过**：早期 JWT 库允许算法为 `none`（无签名）。攻击者把 Header 改成 `{"alg":"none","typ":"JWT"}`、把 Payload 里的 `role` 改成 `ADMIN` 并删掉第三段签名，漏洞库竟然直接跳过验签放行！
2. **密钥混淆攻击（RS256 → HS256）**：认证服务用 `RS256`（私钥签发、**公钥公开**在 JWKS 里给各微服务验签）。攻击者拿走公开的 RSA 公钥文本，把它直接当成 HMAC 对称密钥伪造一枚 `{"alg":"HS256"}` 的管理员令牌；如果 API 盲从 Header 里的 `alg` 去选验签算法，就会用公钥当 HMAC 密钥验签成功！
3. **`kid` 路径穿越或注入攻击**：如果服务端直接把未过滤的 Header `kid` 拼进文件路径（如 `kid: "../../../../dev/null"` 读出空内容当 HMAC 密钥）或直接拼进 SQL 查询，就会被攻击者操纵验签密钥或注入数据库。
4. **缺失 `exp` / `aud` / `iss` 校验**：只验签名不校 `exp` 会导致哪怕客户端忘记带 `exp` 字段也永不过期；不校 `aud` 会导致报表服务收到的令牌跨权调用订单退款接口（Confused Deputy 混淆代理人漏洞）。

在 Go（`github.com/golang-jwt/jwt/v5`）中，必须用显式白名单和强约束选项把四类坑一次性堵死：

```go internal/auth/jwt_verify.go
func VerifyAccessToken(tokenStr string, keyRing map[string]crypto.PublicKey) (*Claims, error) {
	claims := &Claims{}
	token, err := jwt.ParseWithClaims(
		tokenStr,
		claims,
		func(t *jwt.Token) (any, error) {
			// 1. 先检查 kid 是否存在于受控白名单映射（绝不拼路径或拼 SQL！）
			kid, _ := t.Header["kid"].(string)
			pub, ok := keyRing[kid]
			if !ok {
				return nil, errors.New("unknown key id")
			}
			return pub, nil
		},
		// 2. 硬编码只允许非对称 RS256，彻底封死 alg:none 与 HS256 密钥混淆攻击
		jwt.WithValidMethods([]string{jwt.SigningMethodRS256.Alg()}),
		jwt.WithIssuer("https://auth.goticket.example"),
		jwt.WithAudience("goticket-orders-api"),
		jwt.WithExpirationRequired(), // 强制要求令牌必须带 exp 字段
		jwt.WithLeeway(30*time.Second),
	)
	if err != nil || !token.Valid {
		return nil, errors.New("invalid token")
	}
	return claims, nil
}
```

## JWKS 端点缓存与双密钥零停机轮换

线上签名私钥需要定期轮换（如每 90 天更换一次）。注意各 API 服务验签时**绝不能每次收到用户请求都现发 HTTP 去拉认证服务的 `/.well-known/jwks.json`**（那样会把认证服务打挂、还引入额外延迟），而应该在本地内存缓存 JWKS 公钥表：

- **定期后台刷新**：按固定 TTL（如 30~60 分钟）后台刷新内存公钥表；
- **未知 `kid` 按需触发与防刷**：仅当收到未知 `kid` 时触发一次异步/合并拉取，**必须配合 `singleflight` 与最小冷却时间（如 60 秒内最多刷新一次）**，防止攻击者伪造一万个随机 `kid` 把你的认证服务打成 DDoS 瘫痪！

更换签名密钥如果直接删旧换新，线上拿着还没过期的旧 JWT 用户会瞬间全部报 `401`。必须严格按 **3 步双密钥时间表**平滑切换：

```text JWKS 双密钥零停机轮换 3 步时间表 (假设 Access Token 最长 TTL = 15 分钟)
[T0: 预发布新公钥]
  JWKS 公开 [kid=v1, kid=v2]；签发端仍只用 v1 私钥签名
  └─ 等待各微服务本地 JWKS 缓存至少刷新一轮 (如 1 小时)，确保全网服务都已认识 v2

[T1: 切换签发私钥]
  签发端切换为使用 v2 私钥签名；JWKS 仍同时保留 [kid=v1, kid=v2]
  └─ 此时老用户拿 kid=v1 令牌、新用户拿 kid=v2 令牌都能正常验签!
  └─ 持续观察至少: max(AccessToken TTL) + 时钟偏差 (如 15min + 2min)

[T2: 安全下线旧公钥]
  确认全网再无未过期的 v1 令牌，从 JWKS 移除 kid=v1，仅保留 [kid=v2]，销毁 v1 私钥
```

## 独立练习

1. 订单 API 要求 `aud = "goticket-orders-api"`，某报表服务用了同一把签名私钥签发了 `aud = "goticket-reports-api"` 的合法令牌。只校验签名不校验 `aud` 会发生什么？如果出现 `alg`、`iss`、`aud`、`exp` 校验失败，应该在网关/中间件还是业务 Handler 里拦截？
2. 某天运维误把 `v1` 私钥暴露在了公开日志里，需要紧急轮换作废旧密钥。此时能按照正常轮换流程慢慢等到 `T2` 自然过期吗？

## 参考解答

1. 只验签名时，原本只能看报表的令牌就能跨权调用订单 API（Confused Deputy 漏洞）。所有策略校验（`alg` 白名单、签名、`iss`、`aud`、`exp`）必须在进入任何业务 Handler 前由统一的认证中间件拦截并返回 `401 Unauthorized`。
2. 不能！发生私钥泄露属于高危安全事件，必须跳过等待窗口，立刻从 JWKS 中删除被泄露的 `kid=v1`（迫使持有 `v1` 令牌的用户立即失效并重新登录），同时全量吊销历史 Refresh Token 并轮换全部受影响凭据。

## 官方参考

- [JWT · RFC 8725 安全验证最佳实践](https://www.rfc-editor.org/rfc/rfc8725)
- [IETF · JWK 公钥集规范 RFC 7517](https://www.rfc-editor.org/rfc/rfc7517)
- [Go pkg · golang-jwt/jwt/v5 验证选项](https://pkg.go.dev/github.com/golang-jwt/jwt/v5)
