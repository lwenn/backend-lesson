---
id: openapi
title: OpenAPI 作为可验证的接口契约
summary: 文档上明明写着字段必填，生成的客户端或服务端却允许缺失？看懂 OpenAPI 对象约束的位置与契约校验。
---

## 完整 OpenAPI 3.1 结构与关键开关

前后端协作最怕“文档归文档、代码归代码”。**OpenAPI（原 Swagger）** 用一份标准 YAML/JSON 机器可读文件同时描述路径、参数、请求体、响应体和公共模型，既能生成前端 TypeScript SDK 与服务端骨架，也能在自动化测试里直接校验请求与响应是否越界。

```text OpenAPI 3.1 文档四层核心骨架
openapi: 3.1.0 / info          # 规范版本与服务元信息
  ├── paths                    # 路由路径 (/api/v1/orders/{id}) -> HTTP 方法 (get / post)
  │     ├── parameters         # 路径参数 (in: path)、查询参数 (in: query)、请求头 (in: header)
  │     ├── requestBody        # 请求正文 (是否必填 + application/json schema)
  │     └── responses          # 状态码映射 ('201', '400', '409') 与统一错误体
  └── components.schemas       # 可复用数据模型 ($ref 引用，避免到处复制粘贴)
```

编写 OpenAPI 3.1 Schema 时，新手最容易在四个地方出错：
1. **`requestBody.required: true`**：控制整个 HTTP 请求能不能完全不带正文（若漏写，客户端发空请求体也算合法）；
2. **`schema.required: [event_id]`**：控制 JSON 对象里必须出现哪些键——它写在**对象层级**，与 `properties` 平级，**千万不要错写进 `properties.event_id` 里面**；
3. **3.1 版本的联合类型（替代 `nullable: true`）**：OpenAPI 3.1 完全对齐 JSON Schema Draft 2020-12，废弃了 3.0 的 `nullable: true`，改为直接写 `type: ["integer", "null"]`，精确描述 PATCH 接口中允许传数字或 `null` 的字段；
4. **`additionalProperties: false`**：禁止客户端多传未声明的多余字段（对应 Go 解码器的 `DisallowUnknownFields()`）。

## 字段平滑下线与 Go 工程接入选型

注意不要在老接口上一拍脑袋就立刻开启 `additionalProperties: false`。当旧版客户端习惯多传一个废字段时，正确的平滑下线周期分四步：先在 OpenAPI 中给该字段标 **`deprecated: true`** 发出弃用提示 → 服务端保持宽松解析但**彻底忽略**该字段 → 观察监控确认老客户端流量降为 0 → 最后才移除字段并开启 `additionalProperties: false`。

把 OpenAPI 接入 Go 工程主要有两种路线，选型对比如下：

| 接入路线 | 代表工具 | 工作流 | 优缺点与适用阶段 |
| --- | --- | --- | --- |
| 契约优先（Contract-First） | `oapi-codegen` | 先写 `openapi.yaml`，再自动生成 Go 结构体和路由接口 | **文档与代码 100% 强制同步**，适合团队协同和强契约接口；对目录结构有生成约定 |
| 代码优先（Code-First） | `swaggo/swag` | 在 Gin Handler 注释上写 `@Param`/`@Success`，扫描生成文档 | **上手快、对现有代码零侵入**；缺点是注释全靠人工维护，极易与实际逻辑脱节 |

## 动手验证

下面是一份包含路径参数、查询参数、PATCH 联合类型、严格对象约束与复用错误模型的完整 OpenAPI 3.1 文档，可直接在 Swagger Editor 或 `oapi-codegen` 中校验：

```yaml api/openapi.yaml
openapi: 3.1.0
info:
  title: GoTicket API
  version: 1.0.0
paths:
  /api/v1/orders:
    post:
      summary: 创建抢票订单
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/CreateOrderRequest'
      responses:
        '201':
          description: 订单已创建（PENDING）
        '400':
          description: 请求格式或字段校验失败
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
  /api/v1/events/{id}:
    patch:
      summary: 局部更新场次库存
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: integer
            minimum: 1
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/PatchEventRequest'
      responses:
        '200':
          description: 更新成功
components:
  schemas:
    CreateOrderRequest:
      type: object
      required: [event_id]
      additionalProperties: false
      properties:
        event_id:
          type: integer
          format: int64
          minimum: 1
    PatchEventRequest:
      type: object
      additionalProperties: false
      properties:
        stock:
          type: ["integer", "null"]
          minimum: 0
    ErrorResponse:
      type: object
      required: [code, message]
      properties:
        code:
          type: string
        message:
          type: string
```

请对照 `CreateOrderRequest` 检查 4 个样本：`{}`（缺 `event_id` 失败）、`{"event_id": 0}`（小于 `minimum: 1` 失败）、`{"event_id": 1}`（合法通过）、`{"event_id": 1, "user_id": 9}`（被 `additionalProperties: false` 拒绝）。服务端实现时，记得在解码器层也打开未知字段检查，否则契约和代码依然会产生偏差。

## 独立练习

旧版前端习惯在创建订单的请求体里附带 `"user_id": 7`，但新版服务端改从登录态 JWT 中提取当前用户。如果此时立刻在 OpenAPI 和服务端开启 `additionalProperties: false`，会发生什么？正确的平滑过渡顺序是什么？

## 参考解答

一旦立刻开启严格模式，所有还没升级的旧客户端都会因为多传了 `user_id` 而被拒绝并返回 `400`。正确过渡顺序是：① 在 OpenAPI 将 `user_id` 标为 `deprecated: true`，服务端在业务层**彻底忽略**请求体里的 `user_id`（只认 Token 身份）；② 推动客户端全部发版去掉该多余字段并观测埋点确认流量归零；③ 最后才移除该字段定义并开启 `additionalProperties: false`，在回归测试中验证新旧样本。

## 官方参考

- [OpenAPI · 3.1 官方规范文档](https://spec.openapis.org/oas/latest.html)
- [OpenAPI · oapi-codegen Go 代码生成器文档](https://github.com/oapi-codegen/oapi-codegen)
- [Swagger · OpenAPI 数据模型与约束指南](https://swagger.io/docs/specification/v3_0/data-models/data-types/)
