---
name: Viper
category: Web 与工程化
level: 必修
summary: 统一读取配置文件、参数和环境变量。
repo: https://github.com/spf13/viper
docs: https://pkg.go.dev/github.com/spf13/viper
related:
- config
- secrets
---

## 在 GoTicket 中的职责

在组合根新建实例，先确定键与来源的覆盖规则，再解码到配置结构。对连接总数、超时和必要字段做校验，通过后一次发布快照。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/spf13/viper
go doc github.com/spf13/viper
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"github.com/spf13/viper"
)

func main() {
	v := viper.New()
	v.SetDefault("pool", 8)
	if err := v.BindEnv("pool", "GT_POOL"); err != nil {
		panic(err)
	}
	fmt.Println(v.GetInt("pool"))
}
```

在没有设置环境变量的终端运行，预期输出默认值 8。再执行 `GT_POOL=4 go run .`，同一读取位置应得到 4。试着改成无法转换为整数的字符串，观察结果。若连接池配置把 0 解释为不限数量，就应在初始化前明确拒绝非法值。

## 选型与排错

GetInt 的转换结果不能替代错误处理。少量配置可直接用 os.LookupEnv 和 strconv，避免读取全局可变对象。
