---
id: cookie
title: Cookie、跨站请求与来源校验
summary: 会话凭证由用户代理自动附带时，写操作还需要哪些保护？
---

## Cookie 安全属性与 `__Host-` 前缀对照

把会话凭据存进浏览器 `Cookie` 相比存 `localStorage` 有一个天然优势：加上 `HttpOnly` 后即使页面不幸中了 XSS，脚本也读不到凭据原文。但它同时也带来了一个反向麻烦——**浏览器会在访问对应域名时自动附带 Cookie**，从而催生跨站请求伪造（CSRF）。

下表列出生产级会话 Cookie 必须明确配置的全部属性：

| 属性 / 前缀 | 作用机制 | 推荐安全配置 |
| --- | --- | --- |
| `Secure` | 仅允许在 HTTPS 加密信道传输 | 生产环境**必须为 `true`**，防明文网络嗅探劫持 |
| `HttpOnly` | 禁止前端 `document.cookie` 读取 | 认证会话 Cookie **必须为 `true`**，抵御 XSS 直接盗取 |
| `SameSite` | 控制第三方跨站请求是否自动携带 Cookie | 默认 **`Lax`**（放行外部外链 GET 跳转，拦截跨站 POST 表单）；敏感后台可用 **`Strict`** |
| `Path` / `Domain` | 控制 Cookie 发送的域名与路径作用域 | 不写 `Domain` 即锁定当前精确主机（不向子域名泄漏），`Path=/` |
| `__Host-` 名称前缀 | 浏览器强制校验：`Secure=true` + `Path=/` + **禁止设置 `Domain`** | 防止子域名被攻破后种入同名恶意 Cookie 覆盖主站（Cookie Tossing） |

## CSRF 攻击链路与多层防御示意图

理解了浏览器自动带 Cookie 的机制，就能看懂攻击者如何不偷 Cookie 也能盗用受害者权限执行操作：

```text CSRF 攻击与防御链路示意图
攻击路径 (无防伪校验时):
  受害者已登录 goticket.example (浏览器存有 sid Cookie)
    ──▶ 误点恶意网站 evil.example ──▶ 页面自动提交隐藏表单 POST https://goticket.example/orders/1/cancel
    ──▶ 浏览器【自动附带】goticket 的 sid Cookie! ──▶ 服务端以为是用户本人操作，直接取消订单!

防御三道防线 (在 GoTicket 写操作接口同时启用):
  1. Cookie 属性: SameSite=Lax + __Host- 前缀 (跨站 POST 默认不带此 Cookie!)
  2. 来源校验:   核对请求头 Origin (或 Referer) 的 scheme + host + port 是否精确等于受信域名
  3. 防伪令牌:   写请求校验与当前会话绑定的 CSRF Token (如 X-CSRF-Token 自定义头，恶意跨站表单无法设置自定义头)
  4. 语义底线:   所有 GET 请求严格保持只读无副作用!
```

## 动手验证

下面 Go 片段演示如何在响应写入正文前下发高安全性的 `__Host-session` Cookie：

```go internal/middleware/cookie.go
http.SetCookie(w, &http.Cookie{
	Name:     "__Host-session",
	Value:    sessionID,
	Path:     "/",
	Secure:   true,
	HttpOnly: true,
	SameSite: http.SameSiteLaxMode,
	MaxAge:   7 * 24 * 3600,
})
```

注意在本地通过 HTTPS 验证 `Set-Cookie` 响应头以及后续同站/跨站请求行为；由于 `__Host-` 前缀对 `Secure` 有硬性要求，普通明文 `http://127.0.0.1` 下部分浏览器可能会拒绝保存，测试时应配合本地 TLS 证书或检查响应头字段，且严禁把 `sessionID` 原文打印到日志里。

## 独立练习

1. 上面代码里的 `http.Cookie` 为什么刻意留空了 `Domain` 字段？
2. 针对 `POST /api/v1/orders/:id/cancel` 取消订单接口，列举出三种在进入业务事务前就必须被拒绝的异常请求场景。

## 参考解答

1. 因为使用了 `__Host-` 名称前缀，浏览器规范强制要求同时满足 `Secure: true`、`Path: "/"` 且**不指定 `Domain`**，这样才能把凭据严格锁死在当前主机，连同域下的其他子域名都无法读取或覆写它。
2. 三种必拒场景：① 未携带有效会话 Cookie；② `Origin`（含协议、主机和端口三要素）不在受信任白名单内；③ 缺失或校验不匹配当前会话的 `CSRF Token`。此外还必须确保绝不在 `GET` 接口里偷偷执行取消动作。

## 官方参考

- [OWASP · 跨站请求伪造 (CSRF) 防护备忘录](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
- [MDN · Set-Cookie 与 __Host- 前缀规范](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)
