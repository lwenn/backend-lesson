---
id: config
title: 配置加载与启动校验
summary: 同一个镜像如何在测试库和生产库之间切换？
---

## 一次解析再注入

明确默认值、配置文件、环境变量和命令行的覆盖顺序。把超时、地址、连接上限解析为类型明确的结构，在监听前做跨字段校验。密钥通过运行环境提供，日志仅输出脱敏后的来源和版本。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"fmt"
	"time"
)

func main() {
	for _, v := range []string{"500", "500ms", "0s", "-1s"} {
		d, e := time.ParseDuration(v)
		fmt.Println(v, d, e == nil && d > 0)
	}
}
```

## 独立练习

若超时误填 500，是否应该静默使用 30 秒默认值？配置热更新时如何避免一半字段是旧值？

## 参考解答

缺省和填错要分开处理。只有 500ms 通过检查。先完整构造并验证新快照，再一次替换读者看到的引用。现有连接池等有状态资源仍需单独迁移。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/time#ParseDuration)
