---
id: cookie
title: Cookie、跨站请求与来源校验
summary: 会话凭证由用户代理自动附带时，写操作还需要哪些保护？
---

## 分清属性职责

Secure 限制明文传输，HttpOnly 限制脚本读取，SameSite 控制部分跨站附带行为。重要写请求还应验证可信来源以及与会话绑定的防伪令牌。GET 保持只读。

## 动手验证

```go
http.SetCookie(w, &http.Cookie{
    Name:"__Host-session", Value:sessionID, Path:"/",
    Secure:true, HttpOnly:true, SameSite:http.SameSiteLaxMode,
})
```

## 独立练习

为什么示例没有设置 Domain？给取消订单接口列出三种应拒绝的请求。

## 参考解答

Host 前缀要求限定当前主机，Path 为根且设置 Secure。缺失会话、来源不受信任、缺失或不匹配的防伪令牌都应在写操作前拒绝。Origin 比较应包含协议、主机和端口。

## 官方参考

- [cheatsheetseries.owasp.org](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
