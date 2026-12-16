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

先用标准库看清请求是怎样交给处理函数的，再用 Gin 组织路由、校验与日志。通过一条订单接口明确哪些错误在入口处理，哪些必须由业务层或仓储判断。最后用内存服务验证首次提交、重复请求和拒绝访问。
