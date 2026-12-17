---
id: context
title: Context 的传播与取消
summary: 客户端已经关闭页面离开，为什么后端的数据库查询和计算循环还在白白占着连接与 CPU？
---

## 信号需要沿树传播并被消费

在服务端，一条外部请求往往会依次调用 Service、查询数据库、请求下游微服务。如果买家 200ms 就等不及断开了连接，后面的数据库和下游调用继续跑完不仅浪费资源，还可能把连接池拖垮。

`context.Context` 就是贯穿整条调用链的“生命周期广播线”。常见的四个构造方法各有明确边界：
- **`context.Background()` / `context.TODO()`**：用于整个调用树的根起点（`Background` 用于 `main`、初始化和测试；`TODO` 仅作暂时没想好上层传入时的占位）。
- **`context.WithCancel(parent)`**：返回可手动调用的 `cancel()` 信号。
- **`context.WithTimeout(parent, d)` / `WithDeadline(parent, t)`**：到点自动触发取消。**子 Context 只能把截止时间改短，不能比父 Context 更长**，且无论是否超时都必须 `defer cancel()` 释放内部计时器。
- **`context.WithValue(parent, key, val)`**：仅适合传递请求级元数据（如 `request_id`、`trace_id`），**不要把业务参数或数据库连接塞进 Context**，而且键必须用包内私有类型避免冲突。

```text Context 取消树（单向向下传播）
       root (WithCancel)
        ├── stop() 触发 ──▶ childA (WithTimeout 1h) 立即收到 Done!
        │                    └── grandchild 立即收到 Done!
        └── cancel() 只取消 childB ──▶ root 和 childA 不受影响
```

切记：**`ctx.Done()` 关闭只是一个通知，普通 CPU 循环或阻塞代码不会神奇地自动停止**，必须传入 `QueryContext` / `NewRequestWithContext`，或在自己的循环里主动检查 `ctx.Done()`。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。下面的程序同时验证“父级取消立即传导到子级”和“CPU 循环主动消费取消信号退出”：

```go main.go
package main

import (
	"context"
	"fmt"
	"time"
)

func computeLoop(ctx context.Context) error {
	for step := 1; ; step++ {
		select {
		case <-ctx.Done():
			return fmt.Errorf("aborted at step %d: %w", step, ctx.Err())
		default:
			// 模拟一小段纯计算工作
			time.Sleep(15 * time.Millisecond)
		}
	}
}

func main() {
	root, stop := context.WithCancel(context.Background())
	// 尽管给 child 设了 1 小时，但父级提前取消会立刻联动关闭 child.Done()
	child, cancel := context.WithTimeout(root, time.Hour)
	defer cancel()

	go func() {
		time.Sleep(50 * time.Millisecond)
		stop()
	}()

	err := computeLoop(child)
	fmt.Println("loop result:", err)
	fmt.Println("child.Err:", child.Err(), "| root.Err:", root.Err())
}
```

运行后大约 50ms 循环就会在 `step 4` 左右优雅退出，打印 `context canceled`。

## 独立练习

1. 如果把上面代码中 `stop()` 留到最后，只调用子节点的 `cancel()`，父节点 `root` 会一起被取消吗？
2. 下游调用函数自己设置了 `1s` 超时，但传进来的父请求 `ctx` 只剩下 `80ms` 寿命，最终下游最多能运行多久？

## 参考解答

1. 不会。Context 的取消信号**只向子节点单向传播，绝不向上传播**，父请求依然正常继续。
2. 最多 **`80ms`**（派生子 Context 取 `min(父截止时间, 子截止时间)`），实际工程中还要预留出写响应和收尾时间。另外注意：如果一笔出票任务在请求中断后仍需保证完成，应先把订单持久化，交由脱离请求生命周期的独立 Worker 异步接管。

## 官方参考

- [Go · context 标准库文档](https://pkg.go.dev/context)
- [Go · Context 与请求取消博客](https://go.dev/blog/context)
