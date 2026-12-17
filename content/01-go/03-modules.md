---
id: modules
title: 模块路径、版本与可重复构建
summary: 先分清 package 与 module、理解 internal/ 访问规则，再弄懂同事拉下代码却编出不同依赖版本时如何排查。
---

## 先分清包（Package）与模块（Module）

初学者常把“包”和“模块”混为一谈。简单来说：**一个目录就是一个包（同一目录下所有 `.go` 文件声明相同的 `package` 名），一组相关包加上根目录的 `go.mod` 才是一个模块**。模块是 Go 进行版本管理、依赖解析和分发的基本单元。

- **`internal/` 编译器规则**：放在 `internal/` 下的包（例如 `goticket/internal/ticket`）**只允许以 `internal` 父目录为根的模块内部代码导入**，外部模块即使想引用也会被编译器拒绝。这是 Go 用来划定私有实现边界的机制，防止外部调用方依赖你的内部重构细节。
- **`GOPROXY` 与下载校验流程**：执行 `go get` 时，Go 默认依次向环境变量 `GOPROXY`（默认 `https://proxy.golang.org,direct`；国内常见 `https://goproxy.cn,direct`）请求模块元数据和压缩包；代理若返回 404/410 再回退到 `direct` 直连源码仓库。拉下后工具链会向 `GOSUMDB` 核对加密摘要；公司内网私有仓库则通过 `GOPRIVATE=git.example.com/*` 跳过公共代理与公共校验库。

## 读懂 go.mod、go.sum 与 go mod tidy

根目录的 `go.mod` 是模块清单，通常包含四类核心指令：

```text go.mod 与 go.sum 典型片段拆解
// go.mod
module goticket                // 1. 模块导入根路径：内部包导入写成 "goticket/internal/order"
go 1.23                        // 2. 最低 Go 语言特性与工具链版本门槛
require (
    github.com/gin-gonic/gin v1.10.0           // 直接依赖：你的代码显式 import 了它
    github.com/pelletier/go-toml/v2 v2.2.2 // indirect  // 间接依赖：gin 依赖它，记录在此确保版本锁定
)
// replace example.com/sdk => ../sdk           // 4. 临时本地覆盖（提交前必须删掉！）

// go.sum（每个版本固定记录两行 h1 SHA-256 摘要，Base64 编码）
github.com/gin-gonic/gin v1.10.0 h1:n/a...          // 模块完整源码压缩包哈希
github.com/gin-gonic/gin v1.10.0/go.mod h1:x/y...   // 仅该模块 go.mod 文件哈希（算依赖图时无需下源码包）
```

| 指令 / 文件 | 含义与作用 | 常见误区 |
| --- | --- | --- |
| `module goticket` | 声明当前模块的导入根路径 | 发布给他人使用时必须与仓库路径匹配 |
| `go 1.23` | 声明代码使用的最低 Go 语义版本 | 低于此版本的工具链会按需切换或拒绝编译 |
| `// indirect` | 间接依赖标记 | 不能随手删除；当上游未完整声明时由主模块兜底版本 |
| `replace ... => ...` | 临时替换依赖版本或指向本机磁盘目录 | **提交到 Git 后，CI 机器和同事没有该本地目录会全员构建失败** |
| `go.sum` | 校验下载压缩包字节一致性的加密指纹 | 它不是 lockfile，**真正选版本靠 MVS 算法** |

日常增删 `import` 后运行 **`go mod tidy`**，工具会自动做三件事：
1. 扫描全仓源码（含 `*_test.go`）找出新增的外部包并补齐 `require`；
2. 删除代码已不再导入的冗余依赖；
3. 同步补充或清理 `go.sum` 中对应的两行 `h1:` 哈希。

为什么 `go.sum` 要为同一个版本存两行哈希？因为 Go 解析依赖图时只需要读取各依赖的 `go.mod`，单独校验 `.../go.mod h1:...` 就能避免提前下载几百 MB 的无关源码压缩包，只有真正参与编译的模块才会下载并核验完整压缩包哈希。

## 最小版本选择（MVS）与事故排查

传统包管理器常依赖额外的 `lockfile` 来锁死“上次安装时的最新版”，一旦删掉 lockfile 重新解析，就可能悄悄拉到刚发布的新版导致构建漂移。Go 采用**最小版本选择（MVS）**，不需要 lockfile 也能做到可重复构建：**只根据所有 `go.mod` 声明的最低版本要求，取每个依赖下界的最大值**，从不主动升级到仓库里的“最新版本”。

```text MVS 选版示意图
主模块 goticket
  ├── require 库 A v1.0 ──▶ require 公共库 X v1.3
  └── require 库 B v1.0 ──▶ require 公共库 X v1.6

仓库中公共库 X 已有最新版 v1.9，但无人要求 >= v1.9
结论：Go 取下界 max(v1.3, v1.6) = v1.6，而不是 v1.9
```

因为 `max(...)` 是确定性纯函数，只要输入的 `go.mod` 没变，今天编、半年后编，或者在同事电脑与 CI 服务器上编，算出的版本永远一模一样。只有当你显式执行 `go get pkg@v1.9` 主动提升下界时，版本才会推进；降级同理，如果把公共库 X 降到 `v1.2`，而库 B 依然要求 `v1.6`，MVS 也会把要求更高版本的库 B 一并降级或移除，确保构建图始终自洽。

真正破坏可重复构建的，往往是**本地临时配置未清理**：比如本机开启了 `go.work`（多模块工作区），或者 `go.mod` 里残留了 `replace` 本地路径。自己电脑上能靠旁边的兄弟目录编过去，提交到仓库后其他人拉下来直接报错。

## 动手验证

在 `goticket` 根目录执行以下命令。目前只用到标准库时依赖图为空，当你后续使用 `go get <依赖包>` 引入第三方库并用 `go mod tidy` 清理依赖后，可以再次运行这组命令观察变化：

```sh
go env GOMOD GOWORK GOPROXY
go mod graph
GOWORK=off go list -m all
GOWORK=off go build -o ticket-api ./cmd/api
go version -m ticket-api
```

`go mod graph` 每行表示“左侧模块依赖右侧版本”；`GOWORK=off go list -m all` 强制关闭本地工作区并列出最终算出的完整构建列表；`go version -m` 则直接从编译好的二进制文件反查实际打进去的模块版本、编译器版本与 VCS 提交号。当线上行为与本地不符时，对比构建时的 `GOWORK`、`replace` 规则和二进制产物信息，比只盯着本地 `go.mod` 更可靠。

## 独立练习

1. 模块 A 要求库 X `v1.3`，模块 B 要求库 X `v1.6`，仓库最新已发布 `v1.9`。三者没有其他约束时，Go 构建会自动选 `v1.9` 吗？怎样确认编译出的二进制里到底用了哪个版本？
2. 同事在你电脑上刚写完一个本地工具库，用 `replace` 指到 `../utils` 跑通了测试就推送代码，为什么 GitHub Actions 上立刻报 `missing go.mod` 或目录不存在？

## 参考解答

1. 不会，Go 按最小版本选择只取已声明最低版本的最大值，即 **`v1.6`**。先用 `GOWORK=off go list -m all` 查看解析计划，再用 `go version -m <二进制文件>` 核对成品中实际链接的依赖版本。注意：仅出现在构建列表但代码中从未 `import` 的包，不会被编译进最终二进制。
2. `replace ... => ../utils` 指向的是你本机磁盘上的相对路径，CI 机器和同事电脑里并不存在这个兄弟目录。正确做法是先将 `utils` 单独发布版本（或合并到同一仓库的 `internal/` 子包下），删除 `replace` 后执行 `GOWORK=off go build ./...` 验证通过再提交。

## 官方参考

- [Go · 模块参考与 MVS 算法](https://go.dev/ref/mod)
- [Go · internal 包可见性说明](https://go.dev/doc/go1.4#internalpackages)
- [Go · 模块环境变量与 GOPROXY 说明](https://pkg.go.dev/cmd/go#hdr-Environment_variables)
