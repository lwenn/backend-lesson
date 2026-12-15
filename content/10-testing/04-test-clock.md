---
id: test-clock
title: 取消、超时与确定性时间
summary: 等待一分钟的重试逻辑如何在毫秒级测试中验证？
---

## 把时间当作依赖

把当前时间封装成函数，定时等待由可控信号触发。分别测试截止前、恰好截止和截止后。让任务退出也有可观察信号，避免测试结束后仍有后台写入。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"fmt"
	"time"
)

func main() {
	deadline := time.Unix(100, 0)
	for _, sec := range []int64{99, 100, 101} {
		now := time.Unix(sec, 0)
		fmt.Println(sec, !now.Before(deadline))
	}
}
```

## 独立练习

若规定支付必须早于截止时间，哪个结果代表已过期？超过截止后取消与支付同时提交，测试还需要覆盖什么？

## 参考解答

结果 false、true、true。固定时间只覆盖边界判断，还要在真实数据库并行执行两个条件更新，确认互斥、可重试以及对迟到回调的处理。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/testing/synctest)
