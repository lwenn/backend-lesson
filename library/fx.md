---
name: Fx
category: Web 与工程化
level: 进阶
summary: 装配构造函数，按依赖关系管理生命周期。
repo: https://github.com/uber-go/fx
docs: https://pkg.go.dev/go.uber.org/fx
related:
- wiring
- shutdown
---

## 在 GoTicket 中的职责

Provide 注册构造方式，Invoke 建立需要实际解析的入口。把连接池和 Server 的启动停止放到 Lifecycle 中，让接流量晚于依赖就绪，释放依赖晚于排空。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get go.uber.org/fx
go doc go.uber.org/fx
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"go.uber.org/fx"
)

func main() {
	type Port int
	err := fx.ValidateApp(fx.Provide(func() Port { return 8080 }), fx.Invoke(func(Port) {}))
	fmt.Println(err == nil)
}
```

## 选型与排错

移除 Provide 后验证应失败。ValidateApp 检查依赖图，不能证明数据库真的可达。小型项目显式调用构造函数通常更易读，复杂模块可用 Fx 统一启动顺序。
