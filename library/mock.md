---
name: Uber Mock
category: 测试与可观测性
level: 必修
summary: 生成接口替身，验证关键依赖调用。
repo: https://github.com/uber-go/mock
docs: https://pkg.go.dev/go.uber.org/mock/gomock
related:
- test-double
- wiring
---

## 在 GoTicket 中的职责

从消费端的最小接口生成 Mock。为场次读取指定输入和返回值，在非法数量场景限制写入次数。优先断言业务可见行为，避免锁死内部实现步骤。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get go.uber.org/mock/gomock
go doc go.uber.org/mock/gomock
```

## 接入片段

```go
// 先运行 go run go.uber.org/mock/mockgen@latest -source=main.go -destination=mock_store_test.go -package=main
ctrl:=gomock.NewController(t)
store:=NewMockBooking(ctrl)
store.EXPECT().Get(7,42).Return(Order{},ErrMissing).Times(1)
_,err:=store.Get(7,42)
if err!=ErrMissing {t.Fatal(err)}
```

这段代码先单独验证替身的约定。调用参数依次为用户 7、订单 42，返回预设的缺失错误。交换参数或多调用一次都应让测试失败。测试业务逻辑时，把 store 注入查询服务，改由服务发起 Get，再断言它是否正确处理了查无记录的情况。

## 选型与排错

示例基于仓库 examples/booking 的 main.go，可在练习副本中生成测试文件。期望未满足时检查参数类型、调用次数和测试是否使用了注入对象。协议不需要严格交互时 Fake 更简单。
