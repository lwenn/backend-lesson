---
name: Cobra
category: Web 与工程化
level: 选修
summary: 把迁移、校验、补偿组织为有子命令的 CLI。
repo: https://github.com/spf13/cobra
docs: https://pkg.go.dev/github.com/spf13/cobra
related:
- config
- migration
---

## 在 GoTicket 中的职责

将只读核对与实际重放拆成不同子命令。RunE 返回错误给入口，底层函数不直接退出进程，便于测试时检查退出条件。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/spf13/cobra
go doc github.com/spf13/cobra
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"github.com/spf13/cobra"
)

func main() {
	cmd := &cobra.Command{Use: "inspect ID", Args: cobra.ExactArgs(1), RunE: func(c *cobra.Command, args []string) error { fmt.Println("order", args[0]); return nil }}
	cmd.SetArgs([]string{"42"})
	if err := cmd.Execute(); err != nil {
		panic(err)
	}
}
```

`SetArgs` 在进程内模拟输入一个参数，Execute 先检查参数数量，再调用 RunE，所以会打印 `order 42`。改传空切片会在执行前报错。再传入 abc，数量检查仍能通过，说明处理函数还需解析订单号并检查范围。正式接收命令行参数时去掉 SetArgs。

## 选型与排错

只有一个开关时标准 flag 足够；有层次化命令、共享选项和帮助文档时再引入 Cobra。
