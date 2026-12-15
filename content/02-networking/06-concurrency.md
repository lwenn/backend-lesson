---
id: '1.2'
title: 并发模型与 I/O 机制
summary: 跟踪一次网络等待，理解 Goroutine 何时让出执行资源，再用有界工作池控制下游压力。
---

## 进程、线程与 Go GMP 调度模型

进程有独立地址空间，线程共享进程内存。Go 运行时把待运行的 **G**（goroutine）调度到获得 **P**（逻辑处理器）的 **M**（操作系统线程）上。P 有本地队列，空闲时可以从其他队列窃取工作。`GOMAXPROCS` 约束并行执行 Go 代码的能力。

## 阻塞 I/O、非阻塞 I/O 与 Linux epoll

Linux 的 epoll 维护关注的文件描述符集合，就绪时批量返回事件。对支持轮询的网络连接，Go 的 netpoller 让等待 I/O 的协程挂起，运行时可以调度其他工作。一次等待的开销与就绪事件数量有关，注册和删除也有成本。

## 受控并发 · Worker Pool 与 Context 取消

虽然 Goroutine 很轻量，但在生产中无节制地 `go func()` 仍会导致内存暴涨或打垮下游数据库。必须使用带缓冲 Channel 或 `errgroup` 限制最大并发度，并传递 `context.Context` 控制超时与级联取消。

```go internal/worker/pool.go
package worker

import (
	"context"
	"fmt"
	"sync"
)

// ProcessBatch 使用固定数量 Worker 并发处理任务，支持 Context 超时取消
func ProcessBatch(ctx context.Context, jobs []int, concurrency int) error {
	if concurrency < 1 { return fmt.Errorf("invalid concurrency") }
	jobCh := make(chan int, len(jobs))
	for _, j := range jobs {
		jobCh <- j
	}
	close(jobCh)

	var wg sync.WaitGroup
	errCh := make(chan error, 1)

	for i := 0; i < concurrency; i++ {
		wg.Add(1)
		go func(workerID int) {
			defer wg.Done()
			for {
				select {
				case <-ctx.Done():
					return // 上游超时或取消，立即退出防止协程泄漏
				case job, ok := <-jobCh:
					if !ok {
						return
					}
					if err := handleJob(ctx, job); err != nil {
						select {
						case errCh <- fmt.Errorf("worker %d job %d: %w", workerID, job, err):
						default:
						}
						return
					}
				}
			}
		}(i)
	}

	wg.Wait()
	select {
	case err := <-errCh:
		return err
	default:
		return ctx.Err()
	}
}

func handleJob(ctx context.Context, id int) error {
	// 实际 I/O 或计算逻辑
	return nil
}
```

## 容易忽略的细节

- 在发送与接收处都考虑取消。阻塞的数据库调用也要传入 Context。试着传入一个已取消的 Context，检查工作池是否按预期退出。
- 记录容器 CPU 配额、运行时版本与实际 GOMAXPROCS，再解释调度延迟。

## 官方参考

- [Go · 竞态检测](https://go.dev/doc/articles/race_detector)
