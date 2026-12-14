---
title: 异步消息与推送
summary: RabbitMQ、Kafka 与 RocketMQ
icon: messages
tone: cyan
quiz:
  question: Worker 写库成功，还没 ACK 就退出。重启后最重要的保证是什么？
  answers:
    - 禁用所有重试
    - 收到消息立即 ACK
    - 用稳定事件 ID 去重，并让去重与出票一同提交
  correct: C
  explanation: 重投是正常恢复路径。外部操作也需要幂等约束，不能仅凭内存标志判断。
---

验证消息何时可见、何时会重复，以及消费中断时怎样恢复。
