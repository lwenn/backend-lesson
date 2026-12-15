---
id: fanout
title: 并行调用与尾延迟放大
summary: 详情页同时请求十个依赖，每个依赖 99% 的请求在 100ms 内返回。
---

## 整体取决于最慢分支

若所有分支都必须完成且相互独立，全部按时完成概率是各自概率之积。多个依赖共享数据库时相关性会改变估算，需要通过实际 Trace 验证。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"fmt"
)

func main() {
	p := 1.0
	for i := 0; i < 10; i++ {
		p *= 0.99
	}
	fmt.Printf("all %.2f%% slow %.2f%%\n", 100*p, 100*(1-p))
}
```

## 独立练习

若只有场次和价格两个分支必需，其他内容可以稍后获取，核心路径按时返回的概率是多少？

## 参考解答

从约 90.44% 升到 98.01%。为非必要分支单独设置短期限，主请求完成时取消多余工作。合并小查询也可能减少连接池竞争，但要限制批量大小。

## 官方参考

- [research.google](https://research.google/pubs/the-tail-at-scale/)
