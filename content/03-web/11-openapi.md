---
id: openapi
title: OpenAPI 作为可验证的接口契约
summary: 文档上字段写着必填，生成的客户端却允许缺失。
---

## 对象约束的位置

properties 描述出现时的类型，对象级 required 才约束字段是否存在。请求体是否必须提供又由 requestBody.required 控制。先约定路径、状态和错误 schema，再从文档生成客户端并对真实响应做校验。

假设契约要求 POST 必须携带 JSON，且 JSON 必须有正整数 event_id。请求没有正文、正文是空对象、字段是字符串，这三种情况分别违反不同约束。把规则写进同一份文档后，可以用相同样本验证调用端生成的请求和服务端实际接受的范围。

## 动手验证

```yaml
# components.schemas.CreateOrder
type: object
required: [event_id]
properties:
  event_id: { type: integer, format: int64, minimum: 1 }
additionalProperties: false
```

这段定义放在 application/json 的 schema 下。外层 requestBody 还需设置 required 为 true。准备四个样本，分别为空对象、编号 0、编号 1 和多出未知属性的对象。按此定义只有第三个通过。Go 默认解码器可能忽略多余属性，若契约禁止这些字段，处理器也应开启相应检查。

## 独立练习

旧客户端发送 user_id，新版只使用登录身份。启用 additionalProperties: false 后有什么影响？

## 参考解答

旧客户端会被严格校验拒绝。先发布不再发送该字段的客户端，并确保服务端永远不信任这个字段，再切换严格策略。契约测试应同时回放旧版和新版样本。

## 官方参考

- [spec.openapis.org](https://spec.openapis.org/oas/latest.html)
