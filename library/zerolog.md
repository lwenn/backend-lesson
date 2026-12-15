---
name: Zerolog
category: Web 与工程化
level: 选修
summary: 用链式事件构造器输出 JSON 日志。
repo: https://github.com/rs/zerolog
docs: https://pkg.go.dev/github.com/rs/zerolog
related:
- logging
- audit
---

## 在 GoTicket 中的职责

以服务为单位构造基础 Logger，在订单边界绑定本次操作 ID，再用类型化字段描述结果。将普通访问日志与不可采样的资金审计分开。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/rs/zerolog
go doc github.com/rs/zerolog
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"github.com/rs/zerolog"
	"os"
)

func main() {
	l := zerolog.New(os.Stdout).With().Str("service", "ticket").Logger()
	l.Info().Int("order_id", 42).Msg("issued")
}
```

## 选型与排错

尝试去掉 Msg，观察没有任何事件输出。链式 API 的末尾负责实际发送。与 Zap 对比时在同一输出端测量编码、阻塞和每请求分配量。
