---
id: binding
title: 绑定 JSON 与字段存在性
summary: 更新活动时，省略库存和明确设为零需要不同语义。
---

## 零值丢失信息

把整数解进 int 后，零与未传相同。指针能区分明确的零值，但在新建对象上 null 和缺失都得到 nil。需要三态时用 RawMessage 或自定义类型。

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

## 独立练习

预测结果。客户端发送带未知字段的库存调整，如何让接口明确失败？

## 参考解答

依次为 true、false、true。标准库 Decoder 可开启 DisallowUnknownFields，限制请求体大小，第一次解码后再读一次确认 EOF。Gin 里优先使用 ShouldBind 系列自行决定错误响应。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/encoding/json)
