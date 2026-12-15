---
id: openapi
title: OpenAPI 作为可验证的接口契约
summary: 文档上字段写着必填，生成的客户端却允许缺失。
---

## 对象约束的位置

properties 描述出现时的类型，对象级 required 才约束字段是否存在。请求体是否必须提供又由 requestBody.required 控制。先约定路径、状态和错误 schema，再从文档生成客户端并对真实响应做校验。

## 动手验证

```yaml
# components.schemas.CreateOrder
type: object
required: [event_id]
properties:
  event_id: { type: integer, format: int64, minimum: 1 }
additionalProperties: false
```

## 独立练习

旧客户端发送 user_id，新版只使用登录身份。启用 additionalProperties: false 后有什么影响？

## 参考解答

旧客户端会被严格校验拒绝。先发布不再发送该字段的客户端，并确保服务端永远不信任这个字段，再切换严格策略。契约测试应同时回放旧版和新版样本。

## 官方参考

- [spec.openapis.org](https://spec.openapis.org/oas/latest.html)
