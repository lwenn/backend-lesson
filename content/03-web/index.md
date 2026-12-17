---
title: Web 框架与服务架构
summary: Gin、接口契约、分层与依赖装配
icon: network
tone: purple
quiz:
  question: 创建订单时，哪一层负责把售罄翻译为 HTTP 409？
  answers:
  - 仓储
  - HTTP 处理器
  - 领域对象
  correct: B
  explanation: 业务层返回可识别的业务错误。处理器掌握传输协议，负责设置状态、错误码和响应格式。
---

先用标准库 `ServeMux` 看清请求如何匹配处理函数，再用 Gin 串联路由树、中间件、JSON 绑定校验和统一响应。随后掌握三层解耦、依赖注入、配置与结构化日志，最后通过 `httptest` 契约测试搭建出完整的 GoTicket API 骨架。
