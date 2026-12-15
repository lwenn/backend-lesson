---
id: hash-ring
title: 一致性哈希与热点迁移
summary: 缓存节点由三台变四台，按节点数取模会使多少键失效？
---

## 映射的稳定性

哈希环把节点和键映射到同一空间，键归属顺时针遇到的下一节点。新增节点只接手前驱到自身区间。每个物理节点分布多个虚拟点可改善均衡，但不能拆散单个热点键。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"fmt"
)

func main() {
	changed := 0
	for i := 0; i < 1200; i++ {
		if i%3 != i%4 {
			changed++
		}
	}
	fmt.Println(changed)
}
```

## 独立练习

比较输出与均匀哈希环新增一个等权节点时的预期迁移比例。节点扩容后怎样保护数据库？

## 参考解答

取模示例迁移 900 个，即 75%。理想环约迁移四分之一。先预热高频数据，限制并发回源并监控未命中率。环状态不一致时读者可能访问不同缓存，交易正确性不能依赖它。

## 官方参考

- [www.cs.cmu.edu](https://www.cs.cmu.edu/~dga/15-744/S07/papers/dynamo.pdf)
