---
id: ci-lab
title: 让一次错误提交被自动拦住
summary: 验证 CI 能在上线前拦下最后一张票被误判售罄的改动。
isMilestone: true
milestoneBadge: 实战
---

## 建立可重复的流水线

> 工作目录：在 GoTicket 工程根目录与 Git 练习分支上操作，涉及 `internal/ticket/event.go`、`scripts/check.sh` 与 `.github/workflows/ci.yml`。

将前一课准备好的 `scripts/check.sh` 与 `.github/workflows/ci.yml` 提交到仓库后，在仓库设置中启用分支保护规则（Branch Protection），把 `unit-and-race` 和 `integration` 设为合并前必需的状态检查（Required Status Checks）。

按顺序核查三件事：**代码变更能否触发作业**、**作业能否真实发现错误**、**失败状态能否阻止合并与构建**。只看一条全绿的运行记录只能说明“上次刚好过了”，不能证明脚本真的覆盖了核心包、也没漏掉 `set -eu` 导致错误被吞掉。最可靠的验收方式是亲手做一次“故障注入演练”。

## 演练步骤：故意引入 Bug 触发拦截并修复

按下面步骤在独立练习分支操作，分别留存**失败时的 Commit SHA 与 CI 日志**，以及**修复后的全绿 Commit SHA 与日志**：

1. **创建练习分支并确认基线通过**：先本地跑一遍 `sh scripts/check.sh`，确保初始状态干净且全绿。
2. **故意引入 1 个边界 Bug**：打开 `internal/ticket/event.go`，把最后一张票的边界判断 `qty > e.Stock` 故意改错成 `qty >= e.Stock`。这个错误只会破坏“恰好买完剩余库存”的场景。
3. **提交并推送到远端触发 CI**：观察 GitHub Actions（或其他 CI 平台）页面，`unit-and-race` 作业应当自动触发并在 `TestReserve/last` 处报错退出（退出码非 0），PR 页面显示检查失败且“Merge”按钮被拦截。
4. **留存失败证据后提交修复**：记录当前失败的 Commit SHA、失败用例名 `TestReserve/last` 和下载/保存的 `unit-test-logs` 日志；接着把判断改回 `qty > e.Stock`（或执行 `git revert`）再次推送，确认同一流水线重新运行并从失败变为全部通过。

```sh 故障注入演练参考命令（在 GoTicket 仓库根目录执行）
# 1. 新建练习分支并确认当前脚本通过
git checkout -b test/ci-gate
sh scripts/check.sh

# 2. 手动将 internal/ticket/event.go 中的 `if qty > e.Stock` 改为 `if qty >= e.Stock`
#    本地先验证预期失败（TestReserve/last 应报错），再推上远端让 CI 拦截
git diff internal/ticket/event.go
git add internal/ticket/event.go
git commit -m "test: intentionally break last-ticket boundary to verify CI gate"
git push -u origin test/ci-gate
git rev-parse --short HEAD   # 记录触发拦截的 Commit SHA

# 3. 在 CI 确认失败拦截并留存日志后，修复代码并再次推送验证恢复全绿
git revert --no-edit HEAD
git push
git rev-parse --short HEAD   # 记录修复后的 Commit SHA
```

如果推上去之后原本“库存 1、请求 1”的 `TestReserve/last` 竟然仍然显示通过，请立即按三步排查：第一，检查 CI 检出的是否真是刚才的练习分支提交；第二，检查 `scripts/check.sh` 是否真的运行了 `./...` 或 `./internal/ticket`；第三，检查脚本头部是否漏了 `set -eu`，导致某步出错后进程仍返回 `0`。

## 验收清单

- [ ] 同一脚本在本机与 CI 均可执行。 <!-- id:cci-lab_1 -->
- [ ] 错误分支触发了预期测试，并阻止后续构建。 <!-- id:cci-lab_2 -->
- [ ] 修复后测试通过，保留日志与版本号。 <!-- id:cci-lab_3 -->

## 官方参考

- [GitHub Actions · Building and testing Go](https://docs.github.com/en/actions/use-cases-and-examples/building-and-testing/building-and-testing-go)
- [GitHub · 受保护分支与必需状态检查](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)
