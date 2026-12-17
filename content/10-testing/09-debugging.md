---
id: debugging
title: Delve 断点与请求现场
summary: 接口返回库存不足，如何确认是输入解析出错还是读取了错误场次？
---

## 逐层比较同一个请求

> 工作目录：在仓库 `examples/booking` 目录操作（可先对照浏览 `store.go` 与 `main_test.go`）。

遇到测试返回了意料之外的状态码或库存错误时，与其到处插满临时 `fmt.Println` 再事后删除，不如直接用 Go 官方社区主流调试器 **Delve（`dlv`）** 在关键边界打断点，一次性看清入参、局部变量、结构体字段和完整调用栈。

排查一条下单请求的典型边界顺序是：**HTTP 参数绑定 -> 业务入口校验 -> 仓储扣减前后**。如果在处理器解析参数处就已经拿到了错误的 `event_id = 0`，问题在绑定层；如果入参完全正确却在 `Reserve` 里返回了售罄，说明库存状态或查重分支出了岔子。

## 常用 Delve 命令速查

执行下面命令安装 Delve，并确保 `$(go env GOPATH)/bin` 已加入系统 `PATH`（macOS 首次调试可能需要按提示允许 Xcode 开发者工具权限）：

```sh 安装 Delve
go install github.com/go-delve/delve/cmd/dlv@latest
dlv version
```

进入交互终端后，最常用的调试指令只有下面这 8 个：

| 命令 / 缩写 | 作用 | 示例 |
| --- | --- | --- |
| `break` (`b`) | 按函数名或 `文件:行号` 下断点 | `b main.(*Store).Reserve` |
| `condition` (`cond`) | 给已有断点附加触发条件，跳过无关迭代 | `cond 1 user == 7 && token == "a"` |
| `continue` (`c`) | 继续执行直到命中断点或程序结束 | `c` |
| `next` (`n`) | 单步跳过（不进入被调用函数内部） | `n` |
| `step` (`s`) | 单步步入（进入当前行调用的函数） | `s` |
| `print` (`p`) | 打印表达式、结构体字段或变量值 | `p s.stock` |
| `args` / `locals` | 一次性查看当前栈帧的所有形参 / 局部变量 | `args` |
| `goroutines` (`grs`) | 列出所有协程当前状态与挂起位置 | `grs` |

## 动手验证：在 examples/booking 单步跟踪下单

进入仓库 `examples/booking` 目录，用 `dlv test` 挂载 `TestAPI` 并对 `(*Store).Reserve` 下断点。因为 `TestAPI` 会多次调用 `Reserve`，可以顺手加上条件断点精准停在用户 `7` 的某次下单：

```sh 在 examples/booking 目录启动调试
dlv test . -- -test.run TestAPI
```

进入 `(dlv)` 提示符后依次执行命令，终端会呈现类似下面的真实调试现场：

```text Delve 交互调试输出样例
(dlv) break main.(*Store).Reserve
Breakpoint 1 set at 0x104c8a210 for main.(*Store).Reserve() ./store.go:37
(dlv) continue
> [Breakpoint 1] main.(*Store).Reserve() ./store.go:37 (hits goroutine(21):1 total:1)
    35:
    36: // 本地实验用一把锁模拟一次提交。进程退出后没有持久性。
=>  37: func (s *Store) Reserve(user, event int, token string) (Order, bool, error) {
    38: 	s.mu.Lock()
    39: 	defer s.mu.Unlock()
    40: 	k := key{user, token}
(dlv) args
user = 7
event = 1
token = "a"
(dlv) stack
0  0x0000000104c8a210 in main.(*Store).Reserve
   at ./store.go:37
1  0x0000000104c89b40 in main.routes.func1
   at ./main.go:42
...
(dlv) next
(dlv) print s.stock
1
```

如果记不清完整符号名，可以先运行 `funcs Reserve` 模糊检索真实函数签名后再 `break`。排查并发卡死时，`goroutines` 能一次性看出有多少个协程正阻塞在 `sync.Mutex.Lock` 或某个 channel 上，再切过去（`goroutine <id>` + `stack`）查看各自持有的现场。

## 独立练习

为什么在断点处停留几十秒再按 `continue`，用来排查 HTTP 超时或分布式锁过期往往会得出错误结论？下断点时如何避免因为前面增删了几行代码导致行号失效？

## 参考解答

在断点暂停期间，被调试进程停住了，但外部数据库、Redis TTL 或上游客户端的计时器仍在真实流逝，恢复执行后立刻就会触发超时或锁过期假象；排查超时逻辑应优先依赖 [可控时钟](#read/test-clock) 和日志/链路轨迹。为了不依赖具体源码行号，优先按函数符号名设断点（如 `b main.(*Store).Reserve`），或先用 `list` 查看当前源码片段再下断点。

## 官方参考

- [Delve · Go 调试器仓库与命令文档](https://github.com/go-delve/delve)
- [Go · 诊断与调试指南](https://go.dev/doc/diagnostics#debugging)
