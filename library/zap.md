---
name: Zap
category: Web 与工程化
level: 必修
summary: 以类型化字段写入结构化日志。
repo: https://github.com/uber-go/zap
docs: https://pkg.go.dev/go.uber.org/zap
related:
- logging
- logs-query
---

## 在 GoTicket 中的职责

Logger.With 可以给请求派生带订单号的日志对象。高频路径先检查日志级别，再决定是否生成昂贵字段。输出端的吞吐与背压仍决定应用会不会被日志拖慢。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get go.uber.org/zap
go doc go.uber.org/zap
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"go.uber.org/zap"
)

func main() {
	l := zap.NewExample()
	l.With(zap.Int("order_id", 42)).Info("issued", zap.Bool("replay", false))
}
```

With 返回带固定字段的新日志对象，后面的 Info 再补入本次事件的字段。输出中 order_id 应是数字 42，replay 应是布尔值 false。需要记录同一订单的多条事件时，保存 With 返回的对象，在本次处理期间复用，避免其他订单沿用错误的编号。

## 选型与排错

已有 slog 规范时优先统一字段和采集方式。生产环境若调试日志缺失，核对级别、采样、写入端与关闭时的 Sync。
