---
id: handler-test
title: 处理器的契约测试
summary: 不启动真实监听端口，怎样用 httptest 自动化证明参数校验、错误码映射和业务调用次数全部符合契约？
---

## 观察可见行为与编写 *_test.go

只凭 `curl` 手工点一次很难发现回归 Bug。借助 `httptest` 和依赖注入，我们可以在毫秒内测完整个路由器（含中间件顺序、路径匹配和 HTTP 状态码），并且同时验证两件事：
1. **对外的 HTTP 响应**（状态码、Header、JSON 错误码）；
2. **对内的依赖调用次数**（防止处理器写了 `400` 响应却忘了 `return`，导致后面依然偷偷下单！）。

## 动手验证

保存为 `handler_test.go`，在独立目录初始化 `go.mod` 后直接执行 `go test -v ./...`（Go 1.23+）：

```go handler_test.go
package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func newOrderHandler(onCreate func()) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Idempotency-Key") == "" {
			http.Error(w, "missing key", http.StatusBadRequest)
			return
		}
		onCreate()
		w.WriteHeader(http.StatusCreated)
	})
}

func TestOrderHandlerContract(t *testing.T) {
	calls := 0
	h := newOrderHandler(func() { calls++ })

	// 1. 缺少幂等键：必须返回 400 且业务回调次数为 0
	r1 := httptest.NewRequest(http.MethodPost, "/orders", nil)
	w1 := httptest.NewRecorder()
	h.ServeHTTP(w1, r1)
	if w1.Code != http.StatusBadRequest || calls != 0 {
		t.Fatalf("got code=%d calls=%d, want 400 and 0", w1.Code, calls)
	}

	// 2. 带上幂等键：返回 201 且触发 1 次业务写入
	r2 := httptest.NewRequest(http.MethodPost, "/orders", nil)
	r2.Header.Set("Idempotency-Key", "abc")
	w2 := httptest.NewRecorder()
	h.ServeHTTP(w2, r2)
	if w2.Code != http.StatusCreated || calls != 1 {
		t.Fatalf("got code=%d calls=%d, want 201 and 1", w2.Code, calls)
	}
}
```

如果测试中间件链或路径参数，务必在 `go test` 里调用生产代码里的路由注册函数（如 `newRouter()`），不要自己手写一个只测单个函数的孤立包装器。

## 实验：跟踪一次真实下单

接着体验仓库自带的[独立实验代码](https://github.com/lwenn/backend-lesson/tree/main/examples/booking)（本示例采用标准库和内存存储在一个进程里演示完整流程，帮助你直观理解订单流转；它与下一节的 Gin 工程分开运行）。在仓库根目录打开两个终端分别执行：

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

新进程中第一次返回 `201`，第二次重放返回 `200`，两者的 `Location` 都指向订单 `1`。后台协程每秒取出一批任务出票，2 秒后查询状态通常已变成 `ISSUED`。如果立刻查询有时仍是 `PENDING`，属于异步处理的正常中间态。

## 哪一步需要互斥

打开 `examples/booking/store.go` 与 `examples/booking/main_test.go`，找出查重、检查库存、扣票、写订单和追加任务的位置。假如只在修改 map 时加锁，两个请求仍能同时通过查重并各自拿到新订单号。单机版用同一把锁覆盖整个决策；后续部署多实例时则要依靠[数据库事务](#read/2.5)与[幂等约束](#read/idempotency)。

仅在本机实验中使用 `X-Demo-User` 模拟身份头，正式鉴权会在模块 6 实现。按 `Ctrl+C` 停止进程后内存数据会清空。

## 独立练习

如果在 `TestOrderHandlerContract` 末尾再发一次同样带 `Idempotency-Key: abc` 的请求，上面的极简 `newOrderHandler` 会把 `calls` 变成几？为什么光在 Handler 校验了请求头存在还不足以保证幂等？

## 参考解答

`calls` 会变成 `2`。因为 Handler 的输入校验只能证明“请求头不为空”，真正的幂等必须靠业务/仓储层记录已受理的幂等键（同一用户 + 同一键并发或重放时返回原订单，不再扣票也不再新建订单）。

## 验收清单

- [ ] 记录非法请求与两次相同键请求的调用数。 <!-- id:handler-test-1 -->
- [ ] 运行本地示例，核实 201 和 200 指向同一订单。 <!-- id:handler-test-2 -->

## 官方参考

- [Go · net/http/httptest 包文档](https://pkg.go.dev/net/http/httptest)
- [Go · testing 表驱动测试实践](https://go.dev/doc/tutorial/add-a-test)
