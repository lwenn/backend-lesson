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

服务端要能确定一次请求代表谁、凭据是否仍然有效，以及这个人能操作哪一笔订单。分别实现登录、刷新、撤销和资源归属检查，再用两个本地账号交叉验证，核对被拒绝的请求有没有改变数据库状态。
