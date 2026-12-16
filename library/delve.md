---
name: Delve
category: 测试与可观测性
level: 必修
summary: 在本地测试进程中检查参数、栈帧和状态变化。
repo: https://github.com/go-delve/delve
docs: https://github.com/go-delve/delve/tree/master/Documentation
related:
- debugging
- test-clock
---

## 在 GoTicket 中的职责

对最小失败测试启动调试器，用断点观察 Reserve 前后的库存。先检查调用者传入的数量，再进入方法，避免在大并发场景逐条暂停。

## 最小实验

```sh
go install github.com/go-delve/delve/cmd/dlv@latest
cd examples/booking
"$(go env GOPATH)/bin/dlv" test -- -test.run TestAPI
# 在交互终端运行 break main.TestAPI、continue、next、locals
```

先单独运行一次目标测试，记下失败断言，再用调试器在断言前的业务调用处暂停。用 `args` 看输入，`next` 越过这次调用，`locals` 看返回值。若此时库存已经出错，就把断点前移到扣减处，重跑同一用例，找出状态第一次偏离预期的位置。

## 选型与排错

在测试入口暂停后用 list 选择下一处可执行行。若变量被优化掉，改用 dlv test 构建调试目标。时序问题先用竞态检测与可控信号复现，断点会改变调度。
