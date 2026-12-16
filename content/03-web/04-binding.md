---
id: binding
title: 绑定 JSON 与字段存在性
summary: 更新活动时，省略库存和明确设为零需要不同语义。
---

## 零值丢失信息

把整数解进 int 后，零与未传相同。指针能区分明确的零值，但在新建对象上 null 和缺失都得到 nil。需要三态时用 RawMessage 或自定义类型。

假设场次当前余票为 20。更新标题时不提供 stock，应保留 20。明确传 0，表示把场次设为售罄。若允许 null，还得约定它是拒绝、清空还是采用默认策略。先把三种输入和对应行为写成测试，再选能表达这些状态的 Go 类型。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"encoding/json"
	"fmt"
)

func main() {
	for _, s := range []string{"{}", "{\"stock\":0}", "{\"stock\":null}"} {
		var patch struct{ Stock *int }
		if err := json.Unmarshal([]byte(s), &patch); err != nil {
			panic(err)
		}
		fmt.Println(patch.Stock == nil)
	}
}
```

循环每轮都创建全新的结构体。字段缺失时解码器不会赋值，传入 0 时会分配一个指向零的指针，传 null 时会置空。若复用上一次循环里的结构体，缺失字段可能残留旧值。处理多个请求时应让每次绑定拥有独立的目标对象。

## 独立练习

预测结果。客户端发送带未知字段的库存调整，如何让接口明确失败？

## 参考解答

依次为 true、false、true。标准库 Decoder 可开启 DisallowUnknownFields，限制请求体大小，第一次解码后再读一次确认 EOF。Gin 里优先使用 ShouldBind 系列自行决定错误响应。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/encoding/json)
