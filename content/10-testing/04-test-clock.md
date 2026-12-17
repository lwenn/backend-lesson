---
id: test-clock
title: 取消、超时与确定性时间
summary: 等待一分钟的重试逻辑如何在毫秒级测试中验证？
---

## 把时间与等待当作可注入的依赖

> 工作目录：本课代码可在独立实验目录验证，对应 GoTicket 工程中的订单超时检查与异步重试退避模块。

如果在业务函数里直接调用 `time.Now()` 和 `time.Sleep(30 * time.Second)`，测试就会立刻面临两个问题：一是跑完几轮指数退避要硬等一分多钟，二是在恰好接近过期边界时，操作系统调度抖动会让测试时过时挂（Flaky Test）。

让时间测试既快又稳的核心手段是**依赖注入**：

- **判断期限**：把当前时间注入为 `now func() time.Time` 或 `Clock` 接口，让测试随心指定“截止前 1 秒”、“恰好截止”和“截止后 1 秒”。
- **重试退避**：把休眠动作注入为 `sleep func(time.Duration)`（或由 `Clock.After` 驱动），测试里把每次传入的退避时长记录到切片后立即返回，用不到 1 毫秒就能验证总计超过 1 分钟的重试退避序列与重试上限。

## 动手验证：毫秒级测试订单过期与退避重试

下面这段示例同时验证了“预留超时判定”和“带总超时与退避等待的重试循环”。保存为 `clock_test.go` 在独立目录执行 `go test -v .`，整个过程会在几毫秒内结束：

```go clock_test.go
package clockdemo

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"
)

type Clock interface {
	Now() time.Time
	Sleep(d time.Duration)
}

// FakeClock 用可控偏移量推进虚拟时间，记录所有 Sleep 时长但不真实等待。
type FakeClock struct {
	cur    time.Time
	sleeps []time.Duration
}

func (f *FakeClock) Now() time.Time        { return f.cur }
func (f *FakeClock) Advance(d time.Duration) { f.cur = f.cur.Add(d) }
func (f *FakeClock) Sleep(d time.Duration) {
	f.sleeps = append(f.sleeps, d)
	f.cur = f.cur.Add(d) // 虚拟时钟同步推进，让后续超时判断感知时间流逝
}

// IsExpired 约定：到达或超过截止时刻（>= deadline）即视为过期。
func IsExpired(now func() time.Time, deadline time.Time) bool {
	return !now().Before(deadline)
}

// RetryWithBackoff 最多重试 3 次，退避序列为 10s -> 20s -> 40s，并受总耗时上限约束。
func RetryWithBackoff(ctx context.Context, clk Clock, deadline time.Time, op func() error) error {
	backoff := 10 * time.Second
	for {
		if err := op(); err == nil {
			return nil
		}
		if ctx.Err() != nil || !clk.Now().Add(backoff).Before(deadline) {
			return errors.New("retry exhausted or deadline exceeded")
		}
		clk.Sleep(backoff)
		backoff *= 2
	}
}

func TestDeadlineAndBackoffFast(t *testing.T) {
	start := time.Unix(1000, 0)
	deadline := start.Add(60 * time.Second)
	clk := &FakeClock{cur: start}

	// 1. 验证边界时刻：截止前 false，恰好截止与截止后均为 true
	if IsExpired(clk.Now, deadline) {
		t.Fatal("should not expire at start")
	}
	clk.Advance(59 * time.Second)
	if IsExpired(clk.Now, deadline) {
		t.Fatal("should not expire 1s before deadline")
	}
	clk.Advance(1 * time.Second)
	if !IsExpired(clk.Now, deadline) {
		t.Fatal("should expire exactly at deadline")
	}

	// 2. 重置虚拟时钟，验证 60 秒窗口内的退避等待序列（实际耗时 < 1ms）
	clk = &FakeClock{cur: start}
	attempts := 0
	err := RetryWithBackoff(context.Background(), clk, deadline, func() error {
		attempts++
		if attempts < 3 {
			return errors.New("transient error")
		}
		return nil
	})
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	wantSleeps := []time.Duration{10 * time.Second, 20 * time.Second}
	if !reflect.DeepEqual(clk.sleeps, wantSleeps) {
		t.Fatalf("sleeps=%v, want %v", clk.sleeps, wantSleeps)
	}
}
```

运行 `go test -v .`，你会看到本该等待 `10s + 20s = 30s` 的重试测试在 `0.00s` 内结束，而且精确断言了退避间隔 `[10s, 20s]` 与边界行为。如果把 `attempts < 3` 改为永远失败，下一次退避 `40s` 加上已消耗的 `30s` 会超出 `60s` 截止线，`RetryWithBackoff` 就会提前退出而不做无意义的等待。

## Go 1.24 / 1.25 的 `testing/synctest`

手动注入 `Clock` 接口非常适合单元测试新写的业务代码；但如果代码里已经广泛使用了标准库的 `time.NewTimer`、`time.After` 或多个 goroutine 之间通过通道协同等待，逐层穿透传递 `Clock` 接口就会很繁琐。

Go 在 **1.24** 中以实验特性（需设置 `GOEXPERIMENT=synctest`）引入了 `testing/synctest`，并在 **Go 1.25** 中正式将其稳定纳入标准库。它的核心机制是 **虚拟时间气泡（Bubble）**：

- 调用 `synctest.Test(t, func(t *testing.T) { ... })`（Go 1.24 实验版为 `synctest.Run`）时，内部启动的所有 goroutine 都运行在一个隔离的虚拟时钟空间里。
- 当气泡内所有 goroutine 都进入阻塞状态（例如都在等 `time.Sleep`、`time.After` 或等待 channel 接收）时，调度器不会真的干等 60 秒，而是立刻把气泡内的虚拟时钟拨到最近一个定时器的触发点并唤醒对应协程。
- 同时 `synctest.Wait()` 可以等所有相关后台 goroutine 都稳定阻塞后再做断言，彻底消除测试并发超时与后台任务退出时的竞争条件。

## 独立练习

如果业务规则规定“在 `deadline` 这一秒整点提交支付仍然算有效，只有严格晚于 `deadline` 才算过期”，`IsExpired` 里的条件 `!now().Before(deadline)` 应该改成什么？当超时取消任务和用户支付回调并发抵达数据库时，单靠确定性时钟测试还缺了哪一层验证？

## 参考解答

应改为 `now().After(deadline)`（即 `99` 和 `100` 返回 `false`，`101` 返回 `true`）。确定性时钟只验证了单机边界计算与重试逻辑，无法覆盖并发写冲突；上线前还必须在真实数据库对“超时关闭订单”与“支付成功回调”并发执行条件更新（如 `WHERE status = 'PENDING'`），确认只有一个能修改成功且不会出现既已关单又收款的状态错乱。

## 官方参考

- [Go · testing/synctest 标准库文档](https://pkg.go.dev/testing/synctest)
- [Go · time 标准库文档](https://pkg.go.dev/time)
