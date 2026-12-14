---
title: 认证授权与安全
summary: JWT、OAuth 2.0 与权限控制
icon: shield
tone: purple
quiz:
  question: 用户登出时仅删除 Refresh Token，未过期的签名 Access Token 怎么办？
  answers:
    - 立即在所有进程失效
    - 只做本地验签的服务仍可能接受它
    - 自动与 Refresh Token 一起过期
  correct: B
  explanation: 撤销刷新凭据阻止后续换发。若要求访问凭据立即失效，还需服务端会话状态或其他撤销机制。
---

实现登录、刷新和登出，确保普通用户只能操作自己的订单。
