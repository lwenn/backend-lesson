---
id: ci-lab
title: 让一次错误提交被自动拦住
summary: 验证 CI 能在上线前拦下最后一张票被误判售罄的改动。
isMilestone: true
---

## 建立可重复的流水线

任选 CI 平台，让每个合并请求执行检查脚本。将数据库集成测试放在独立作业中，先启动专用数据库，再执行迁移、种子脚本和测试。

## 用失败验证检查有效

在练习分支把 `qty > e.Stock` 临时改成 `qty >= e.Stock`。确认 TestReserve/last 失败，恢复代码后重新运行。记录提交号、失败输出和修复证据。

## 验收清单

- [ ] 同一脚本在本机与 CI 均可执行。 <!-- id:cci-lab_1 -->
- [ ] 错误分支触发了预期测试，并阻止后续构建。 <!-- id:cci-lab_2 -->
- [ ] 修复后测试通过，保留日志与版本号。 <!-- id:cci-lab_3 -->

## 官方参考

- [Go · 编写测试](https://go.dev/doc/tutorial/add-a-test)
- [Go · 竞态检测](https://go.dev/doc/articles/race_detector)
