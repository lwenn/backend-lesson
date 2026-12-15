---
id: oauth-flow
title: 授权码交换与 PKCE
summary: 第三方登录回调中的临时授权码如何绑定到最初发起登录的会话？
---

## 分开三个关联值

应用为本次流程生成 state 和高熵 verifier，将其 S256 摘要随请求发送。回调先验证一次性 state，交换时提交 verifier。采用 OpenID Connect 登录时还要验证 ID Token 与 nonce。

## 案例推演

在本地模拟授权服务器记录一条流程：开始、用户同意、回调、交换、建立本地会话。每步写下谁持有 code、verifier 和用户身份；回调地址须与预注册地址精确匹配。

## 独立练习

如果用户开两个窗口同时登录，只在会话中保存一个 verifier 有什么后果？

## 参考解答

后一次会覆盖前一次。按一次性 state 保存独立的 verifier、nonce、回跳目标和过期时间，消费后删除。身份映射以可信签发者和 subject 组合为准。

## 官方参考

- [www.rfc-editor.org](https://www.rfc-editor.org/rfc/rfc9700)
