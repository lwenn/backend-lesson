---
id: '4.1'
title: 会话、JWT 与 OAuth 2.0
summary: 深入对比 Session 与 JWT、生产级双 Token 轮换与主动撤销机制，以及 OAuth2 / OIDC 服务端完整流程。
---

## Session vs JWT 与双 Token 机制

Session 可以由服务端按会话撤销。常见签名 JWT 的载荷采用 Base64URL 编码，持有者可以读取。练习使用短期 Access Token 和随机 Refresh Token，服务端只保留刷新凭据摘要并轮换。删除刷新凭据后，已签发的访问令牌可继续有效到过期。若要立即撤销，增加服务端会话检查或撤销表。

## OAuth2 Authorization Code 服务端流程

用授权码和 PKCE。发起前保存 state、code_verifier，OIDC 登录再生成 nonce。回调核验 state，向令牌端点出示 code 和 verifier，机密客户端再按注册方式认证。OIDC 还要验证 ID Token 的签名、签发者、受众、有效期及 nonce。

## 容易忽略的细节

- JWT 验签时必须显式校验签名算法（如强制要求 `HS256` 或 `RS256`），防止攻击者将 Header 改为 `"alg": "none"` 绕过签名校验。

## 官方参考

- [JWT · RFC 8725](https://www.rfc-editor.org/rfc/rfc8725)
- [OAuth · RFC 9700](https://www.rfc-editor.org/rfc/rfc9700)
