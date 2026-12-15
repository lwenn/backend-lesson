---
id: context
title: Context 的传播与取消
summary: 客户端已经离开，数据库查询为何还占着连接？
---

## 信号需要被消费

从请求取得父 Context，依次传到 Service、数据库和下游请求。子节点继承更早的截止时间，取消会沿树向下传播，调用 cancel 释放计时器资源。Done 关闭只是通知，普通 CPU 循环不会自行停止。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"context"
	"fmt"
	"time"
)

func main() {
	root, stop := context.WithCancel(context.Background())
	child, cancel := context.WithTimeout(root, time.Hour)
	defer cancel()
	stop()
	<-child.Done()
	fmt.Println(child.Err(), root.Err())
}
```

## 独立练习

只调用 cancel，保留 stop 到最后。父请求是否也被取消？下游给了 1 秒超时，父请求只剩 80ms，实际可用多久？

## 参考解答

子节点取消不向上传播，父请求仍可继续。有效期限最多 80ms，还要给错误处理留时间。数据库使用 QueryContext 或驱动的带 ctx 接口。必须跨请求继续的出票任务应先持久化，交由独立生命周期的 worker 接管。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/context)
