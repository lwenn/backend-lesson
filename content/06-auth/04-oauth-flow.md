---
id: oauth-flow
title: 授权码交换与 PKCE
summary: 第三方登录回调中的临时授权码如何绑定到最初发起登录的会话？
---

## 为什么不能把 Access Token 直接塞进浏览器 URL 回调

早期的 OAuth 2.0 曾有一种“隐式流（Implicit Flow）”：授权服务器直接把 Access Token 拼在浏览器 `302` 重定向 URL 的 `#access_token=...` 后面跳回应用。这种做法如今已被 **RFC 9700** 彻底废弃，原因很直接：

1. **URL 通道天然泄露风险高**：浏览器历史记录、插件脚本、错误跳转时的 `Referer` 请求头、手机端 Deep Link 劫持，都会把暴露在 URL 里的长期访问令牌直接拱手让人；
2. **缺少后端到后端的身份核验**：浏览器端拿到的令牌无法证明“换取令牌的人就是当初合法注册的应用后端”。

因此现代标准的“第三方登录”（例如“使用 GitHub / Google / 企业 SSO 登录 GoTicket”）一律采用 **Authorization Code + PKCE + OIDC**：浏览器只负责传递一次性的**短时授权码（`code`）**，真正高价值的 `Access Token` 和 `ID Token` 必须由 GoTicket 后端通过后端到后端（Back-Channel）HTTPS 直连 `/token` 端点秘密换取！

```text OAuth 2.0 Authorization Code + PKCE + OIDC 完整时序图
用户浏览器                     GoTicket 后端 (Client)                身份服务 (IdP / Auth Server)
  │                                  │                                         │
  │──1. 点击第三方登录──────────────▶│ 生成高熵随机 state、nonce、code_verifier  │
  │                                  │ 计算 code_challenge = BASE64URL(SHA256(verifier))
  │                                  │ 存 oauth_states[state] = {verifier, nonce, browser_sid}
  │◀─2. 302 重定向到 IdP 授权页──────│ (携带 client_id, redirect_uri, state, code_challenge,
  │                                  │  code_challenge_method=S256, nonce)     │
  │──3. 在 IdP 完成登录并同意授权─────────────────────────────────────────────▶│
  │◀─4. 302 回调 GoTicket?code=XYZ&state=ABC───────────────────────────────────│
  │                                  │                                         │
  │──5. 带着 code 和 state 回调─────▶│ 核对 state 存在且匹配当前浏览器会话，立即删除作废
  │                                  │──6. Back-Channel 直连 /token 端点──────▶│
  │                                  │    (提交 client_secret + code + code_verifier)
  │                                  │                                 IdP 验证 SHA256(verifier)==challenge
  │                                  │◀─7. 返回 Access Token + OIDC ID Token───│
  │                                  │ 8. 验签 ID Token (iss, aud, exp, nonce)
  │                                  │    按 (iss, sub) 映射本地账号并签发本地会话
  │◀─9. 登录成功写入 HttpOnly 会话───│
```

## `state`、PKCE 与 `nonce` 如何各自堵住不同攻击

把原本“一步跳回”拆成带着三个随机绑定值跑一圈，每一项都精准对应一种真实的网络攻击手法：

| 安全参数 | 生成规则与存放位置 | 校验方与消费方式 | 防止的核心攻击 |
| --- | --- | --- | --- |
| **`code_verifier` / `code_challenge`**（PKCE） | 发起方生成 43~128 字符高熵随机 `code_verifier`；只把 `BASE64URL(SHA256(verifier))` 作为 `code_challenge` 发给 IdP | 兑换 `/token` 时把明文 `code_verifier` 提交给 IdP，由 IdP 做哈希比对 | **防止授权码截获与注入攻击**：对于移动端 App 或纯 SPA 等无法保密 `client_secret` 的公共客户端，即便恶意 App 劫持了系统回调 URL 偷走 `code`，没有原始 `code_verifier` 也换不出任何令牌！ |
| **`state`** | 后端生成高熵随机值，绑定当前发起登录的浏览器临时 HttpOnly Cookie | 回调阶段由 GoTicket 后端核对一致后**立即删除作废** | **防止登录 CSRF（登录固定攻击）**：阻止攻击者把自己账号授权得到的 `code` 回调链接发给受害者点击，强迫受害者把浏览器登录进攻击者账号 |
| **`nonce`** | 后端生成并与 `state` 同表暂存 | 解析 OIDC 返回的 JWT 格式 `ID Token` 时核对载荷里的 `nonce` | **防止 ID Token 重放攻击**：将身份凭证死死绑定到这一次具体的登录流程，无法拿旧的 `ID Token` 跨流程冒充 |
| **`code`** | IdP 颁发的短时（如 60 秒）一次性临时凭据 | 后端直连兑换（用过一次立刻作废） | 把敏感 Token 隔离在服务器之间传输，永不出现在浏览器地址栏 |

在 Go 中生成 PKCE 参数非常简洁（注意必须用密码学安全随机源 `crypto/rand` 和无填充 `base64.RawURLEncoding`）：

```go internal/auth/pkce.go
func NewPKCEPair() (verifier, challenge string, err error) {
	buf := make([]byte, 32) // 32 字节随机数 -> Base64URL 编码后为 43 字符（符合 RFC 7636 长度要求）
	if _, err := rand.Read(buf); err != nil {
		return "", "", err
	}
	verifier = base64.RawURLEncoding.EncodeToString(buf)
	sum := sha256.Sum256([]byte(verifier))
	challenge = base64.RawURLEncoding.EncodeToString(sum[:]) // code_challenge_method = "S256"
	return verifier, challenge, nil
}
```

## 生产表结构与状态映射设计

把第三方登录真正写进工程数据库时，建议明确建好两张表（临时流转状态也可放 Redis 设 5 分钟 TTL）：

```sql OAuth 流程状态暂存与外部身份映射设计示例
-- 1. 临时登录态绑定表 (可用 Redis Hash 替代，TTL = 5min，消费一次即删)
CREATE TABLE oauth_states (
    state         TEXT PRIMARY KEY,          -- 随机高熵 state，作为主键支持同一用户多标签页并发登录
    browser_bind  TEXT NOT NULL,             -- 绑定浏览器 HttpOnly 临时 Cookie 哈希值，防跨端 CSRF
    code_verifier TEXT NOT NULL,             -- PKCE 明文密钥，回调兑换时提交给 IdP
    nonce         TEXT NOT NULL,             -- 校验 OIDC ID Token 用
    redirect_to   TEXT NOT NULL DEFAULT '/', -- 须校验为站内相对路径，防开放重定向
    expires_at    TIMESTAMPTZ NOT NULL
);

-- 2. 外部身份与本地用户映射表
CREATE TABLE user_identities (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    issuer      TEXT NOT NULL,               -- 如 'https://accounts.google.com' 或 'github'
    subject     TEXT NOT NULL,               -- IdP 内部不可变的用户唯一 ID (sub)
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (issuer, subject)                 -- 铁律: 必须用 (issuer, subject) 联合唯一绑定!
);
```

落地时还必须守住三条红线：
1. **精确校验 `redirect_uri`**：授权服务器配置里必须做逐字精确匹配，严禁通配符或前缀匹配，防止开放重定向漏洞把 `code` 漏到恶意域名；
2. **严禁仅凭未验证邮箱自动合并账号**：不同身份源里的 `sub` 可能撞号，且不能因为某第三方平台传回一个未验真邮箱 `alice@example.com` 就直接把用户并进本地已有账号（否则攻击者在第三方注册同邮箱即可接管本地账号），必须以 **`(issuer, subject)`** 为准，合并老账号前需先校验当前登录态或邮箱所有权；
3. **一次性消费 `state`**：用户刷新回调页二次提交同一个 `code` 和 `state` 时，因记录已被删除，后端应干净地提示“登录流程已过期，请重新点击登录”。

## 独立练习

1. 如果用户在同一浏览器同时打开两个标签页先后点击“GitHub 登录”，而后端代码只在一个用户会话键里覆盖保存了唯一一份 `code_verifier` 和 `nonce`，会发生什么后果？应该如何改造？
2. 某后端工程师觉得“我们是 Confidential Client（有 `client_secret`），反正都在服务端直连 `/token`，没必要再上 PKCE 了”。这种想法有什么盲区？

## 参考解答

1. 第二个标签页发起登录时会覆盖掉第一个标签页保存的 `code_verifier` 和 `nonce`，导致用户先完成第一页授权回调时兑换 `/token` 或校验 `ID Token` 失败。正确设计是以每次登录新生成的 **`state`** 作为存储主键（上表中的 `oauth_states` 或 Redis `oauth:state:{state}`），支持同一用户多窗口并发安全登录。
2. 依然强烈建议开启 PKCE（RFC 9700 已将其列为所有客户端的推荐标准）：除了防止授权码注入（Authorization Code Injection）攻击外，万一某次运维误把部分逻辑迁到前端、或者测试环境泄露了通用 `client_secret`，PKCE 仍能作为第二道防线阻止拿偷来的 `code` 换走令牌。

## 官方参考

- [OAuth 2.0 · RFC 9700 安全最佳实践](https://www.rfc-editor.org/rfc/rfc9700)
- [OAuth 2.0 · PKCE 规范 RFC 7636](https://www.rfc-editor.org/rfc/rfc7636)
- [OpenID Connect · Core 身份认证协议](https://openid.net/specs/openid-connect-core-1_0.html)
