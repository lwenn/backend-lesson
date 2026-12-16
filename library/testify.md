---
name: Testify
category: 测试与可观测性
level: 必修
summary: 为 Go 测试提供断言和失败上下文。
repo: https://github.com/stretchr/testify
docs: https://pkg.go.dev/github.com/stretchr/testify
related:
- go
- tests
- test-double
---

## 在 GoTicket 中的职责

require 用于失败后不能继续的前置条件，assert 可以继续收集独立差异。断言应表达业务不变量，避免把整份响应与不稳定的时间戳一起比对。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/stretchr/testify
go doc github.com/stretchr/testify
```

## 接入片段

```go
// 在 ticket 包的 _test.go 中导入 testing、assert、require
func TestLastTicket(t *testing.T){
    e:=Event{Stock:1}
    require.NoError(t,e.Reserve(1))
    assert.Equal(t,0,e.Stock)
    assert.ErrorIs(t,e.Reserve(1),ErrSoldOut)
}
```

第一次预订成功是后续判断的前提，require 失败时会立刻终止这条测试。之后用 assert 检查库存和第二次预订的错误，即使库存不对仍可收集第二个结果。再补一次库存断言，确认失败的预订也没有把库存减成负数。

## 选型与排错

把首个参数改为 2，观察 require 立即中止。不要在额外 goroutine 中直接调用要求 FailNow 的断言，先收集结果，由测试主 goroutine 判断。
