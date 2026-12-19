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

订单写入数据库后，出票和通知可能在不同进程里完成。先分清发布确认、消费确认和业务提交，再用发件箱与去重记录衔接它们。在提交后刻意中断消费者，观察同一事件再次投递时怎样避免重复出票。
