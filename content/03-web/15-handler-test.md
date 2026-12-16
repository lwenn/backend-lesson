---
id: handler-test
title: 处理器的契约测试
summary: 没有启动端口，怎么证明请求参数真的传到了业务层？
---

## 观察可见行为

使用真实的路由和 httptest 构造请求，在业务边界替换存储。既断言响应，也断言拒绝请求时没有发生业务写入。测试整个路由可以发现中间件顺序和路径匹配问题。

一个测试可以分三步完成。先准备表示依赖调用次数的计数器，再交给处理器一条缺少必要字段的请求，最后同时检查 HTTP 结果和计数器。只检查 400 可能漏掉一种严重错误，即处理器写了错误响应却忘记 return，仍继续创建订单。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
)

func main() {
	calls := 0
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Idempotency-Key") == "" {
			http.Error(w, "missing key", 400)
			return
		}
		calls++
		w.WriteHeader(201)
	})
	for _, k := range []string{"", "abc"} {
		r := httptest.NewRequest("POST", "/orders", nil)
		r.Header.Set("Idempotency-Key", k)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		fmt.Println(w.Code, calls)
	}
}
```

NewRequest 构造请求，NewRecorder 保存写入的状态和正文。直接调用 ServeHTTP 能让每个用例在同一进程内完成。若要测试路径参数或中间件，应把调用对象换成完整路由器，并沿用生产代码中的路由注册函数。

## 实验：跟踪一次真实下单

先在上面的处理器里重复 abc 请求，记下业务调用数。再打开[独立实验代码](https://github.com/lwenn/backend-lesson/tree/main/examples/booking)，从本仓库根目录执行下面的命令。示例使用标准库，在一个进程里实现了订单查询、去重和异步出票。它与后续 Gin 工程分开运行。

```sh 终端 A
cd examples/booking
go test -v ./...
go run .
```

```sh 终端 B
url=http://127.0.0.1:8080/api/v1/orders
for i in 1 2; do
  curl -i "$url" -H 'Content-Type: application/json' \
    -H 'X-Demo-User: 7' -H 'Idempotency-Key: demo-42' -d '{"event_id":1}'
done
sleep 2
curl -i "$url/1" -H 'X-Demo-User: 7'
```

新进程中第一次返回 201，重放返回 200。两次的 Location 都指向订单 1。后台每秒取出一批任务，查询时通常已变成 ISSUED。立刻重试有时仍是 PENDING，比较的是业务编号和扣票次数。若首次就得到 200，检查是否复用了之前的键。

## 哪一步需要互斥

在 store.go 中找出查重、检查库存、扣票、写订单和追加任务的位置。假如只在修改 map 时加锁，两个请求可以同时通过查重。即使 map 访问本身安全，购买者仍可能拿到两个订单号。这里用同一把锁覆盖整个决策。在多个进程中需要[数据库事务](#read/2.5)与[幂等约束](#read/idempotency)。

仅在本机使用模拟身份头。完成后按 Ctrl+C 停止，内存数据会清空。

## 独立练习

再加一次相同的 abc 请求。为什么处理器验证通过不能证明幂等？

## 参考解答

原输出 400 0 和 201 1。第三次会把调用数增至 2。输入校验只判断键存在，真正的去重要覆盖并发写入和重复返回的结果。

## 验收清单

- [ ] 记录非法请求与两次相同键请求的调用数。 <!-- id:handler-test-1 -->
- [ ] 运行本地示例，核实 201 和 200 指向同一订单。 <!-- id:handler-test-2 -->

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/net/http/httptest)
