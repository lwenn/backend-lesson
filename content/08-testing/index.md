---
title: 自动化测试与 CI
summary: 接口测试、竞态检测与持续集成
icon: flask
tone: blue
quiz:
  question: go test -race 通过，能说明跨实例抢票不会超卖吗？
  answers:
    - 能，所有并发问题都被排除了
    - 不能，还要验证真实数据库事务与库存守恒
    - 能，只要把压测也放在单进程里
  correct: B
  explanation: 竞态检测器关注已执行路径中的内存访问。两个服务实例可以各自没有内存竞争，同时错误地更新共享数据库。
---

把关键业务约束变成回归测试，并验证流水线能拦截错误提交。
