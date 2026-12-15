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

把场次查询和下单从路由接到业务层。先用内存存储做行为测试，下一模块再接入事务。
