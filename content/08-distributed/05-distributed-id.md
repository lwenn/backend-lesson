---
id: distributed-id
title: 分布式 ID 与时钟回退
summary: 订单号需要跨节点生成，还能否按号码判断成交先后？
---

## 唯一性取决于分配规则

时间戳、节点号与毫秒内序列组合可以近似有序。节点号重复、同毫秒序列溢出、机器回拨都可能破坏唯一性。数据库序列也会跳号，分配时刻不等于提交时刻。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"fmt"
)

func main() {
	ms, node, seq := uint64(123), uint64(7), uint64(12)
	id := (ms << 22) | (node << 12) | seq
	fmt.Println(id>>22, (id>>12)&1023, id&4095)
}
```

## 独立练习

节点号占 10 位、序列占 12 位。同毫秒收到第 4097 个请求如何处理？

## 参考解答

最多 1024 个编号，每节点每毫秒 4096 个序号。等待下一刻、拒绝或换用另一分配机制，不能直接回绕。明确回拨策略，保留唯一约束作最终检查。

## 官方参考

- [www.rfc-editor.org](https://www.rfc-editor.org/rfc/rfc9562)
