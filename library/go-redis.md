---
name: go-redis
category: 数据库与缓存
level: 必修
summary: 管理 Redis 连接、超时、批处理与缓存读取。
repo: https://github.com/redis/go-redis
docs: https://pkg.go.dev/github.com/redis/go-redis/v9
related:
- '3.2'
- pipeline
- redis-loop
---

## 在 GoTicket 中的职责

Client 持有连接池，按服务生命周期复用。Get 返回 redis.Nil 代表未命中，网络错误是另一条分支。必须对回源设置并发预算，避免故障时压垮交易库。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/redis/go-redis/v9
go doc github.com/redis/go-redis/v9
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"context"
	"fmt"
	"github.com/redis/go-redis/v9"
	"time"
)

func main() {
	c := redis.NewClient(&redis.Options{Addr: "127.0.0.1:6379"})
	defer c.Close()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	v, err := c.Get(ctx, "demo:event:42").Result()
	fmt.Println(v, err == redis.Nil, err)
}
```

先在本机启动一个空的 Redis 练习实例，在这个库上运行，第二列应为 true，表示 Redis 成功回答了查询，但键不存在。用 `redis-cli SET demo:event:42 open` 写入后再运行，会读到 open，第二列为 false。若地址或端口填错，第二列也是 false，此时最后一列会给出连接错误，所以不能只看布尔值。

## 选型与排错

命令本身很快但请求超时，检查池等待、网络以及客户端重试次数。
