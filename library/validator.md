---
name: go-playground/validator
category: Web 与工程化
level: 必修
summary: 把可复用的字段约束放到输入结构体。
repo: https://github.com/go-playground/validator
docs: https://pkg.go.dev/github.com/go-playground/validator/v10
related:
- validation
- binding
---

## 在 GoTicket 中的职责

在启动阶段注册自定义规则，多个请求共享验证器，以便复用解析后的类型信息。区分输入缺失和数值零；依赖数据库当前状态的检查仍然放在写入路径。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/go-playground/validator/v10
go doc github.com/go-playground/validator/v10
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"github.com/go-playground/validator/v10"
)

func main() {
	v := validator.New()
	for _, n := range []int{0, 1, 4, 5} {
		fmt.Println(n, v.Var(n, "min=1,max=4") == nil)
	}
}
```

数量 0 和 5 在范围外，1 和 4 分别落在两个允许的边界上，因此结果依次是 false、true、true、false。这里检查的是单次申请的数量。若用户此前已经买了 3 张，想限制每人累计最多 4 张，还得在写入时结合该用户已有购票记录判断。

## 选型与排错

结构体默认读取 validate 标签，Gin 通常用 binding。若校验意外跳过，先检查字段是否导出、标签名是否匹配和 omitempty 的影响。
