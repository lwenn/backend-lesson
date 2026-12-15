# GoTicket 本地订单实验

准备 Go 1.23 或以上版本。这个小服务只依赖标准库，供你跟踪一次下单从 HTTP 到库存变化和异步出票的过程。代码与手册中的 Gin 工程相互独立。先停止其他占用 8080 端口的服务。

## 启动与检查

从仓库根目录进入示例。若机器支持竞态检测，额外执行 `go test -race -count=10 ./...`，这一步通常需要 C 编译器。

```sh
cd examples/booking
go test -v ./...
go run .
```

打开第二个终端，在全新启动的服务上运行。观察响应里的状态码、Location 和订单号。

```sh
base=http://127.0.0.1:8080
curl -i "$base/healthz"
for i in 1 2; do
  curl -i "$base/api/v1/orders" -H 'Content-Type: application/json' \
    -H 'X-Demo-User: 7' -H 'Idempotency-Key: demo-42' -d '{"event_id":1}'
done
sleep 2
curl -i -H 'X-Demo-User: 7' "$base/api/v1/orders/1"
curl -i -H 'X-Demo-User: 8' "$base/api/v1/orders/1"
```

| 操作 | 预期结果 | 需要保持的约束 |
| --- | --- | --- |
| 首次下单 | 201，PENDING，订单 1 | 库存从 10 减至 9 |
| 同一用户重试 | 200，仍为订单 1 | 不再扣库存，状态可能已更新 |
| 每秒一次的后台处理结束后查询 | 200，ISSUED | 每张订单只能成功出票一次 |
| 用户 8 查询用户 7 的订单 | 404 | 不披露他人订单 |
| 用户 7 沿用 demo-42 改订场次 2 | 409，key_reused | 同一键不能改变请求语义 |

## 读代码与扩展实验

1. 从 `main.go` 的 `routes` 进入 `Booking.Reserve`，在 `store.go` 找到首次请求和重复请求的分支。考虑库存已经售罄时两者的检查顺序。
2. 在 `main_test.go` 阅读 `TestRush`。100 个不同用户各抢一张应成功 10 单。同一用户并发重放同一请求应只有 1 单，每组测试都从 10 张票开始。尝试把查重移到售罄判断之后，观察 `TestAPI` 中哪条断言失败。
3. 按 Ctrl+C 后重新启动，再查订单 1。所有数据都在内存中，进程退出会清空记录。尝试将存储替换为 [PostgreSQL 事务](https://lwenn.github.io/backend-lesson/#read/2.5)，用[事务发件箱](https://lwenn.github.io/backend-lesson/#read/outbox)连接后台任务，再加入重启恢复测试。

服务仅监听回环地址。任何本地请求都可以填写 `X-Demo-User`，它只用于模拟身份，不能用于真实鉴权。互斥锁只保护单个进程，后台队列不持久化。请勿将此示例对外部署。
