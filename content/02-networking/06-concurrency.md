---
id: '1.2'
title: 并发模型与 I/O 机制
summary: 跟踪一次网络等待，理解 Goroutine 何时让出执行资源，再用有界工作池控制下游压力。
---

## 进程、线程与 Go GMP 调度模型

进程有独立地址空间，线程共享进程内存。Go 运行时把待运行的 **G**（goroutine）调度到获得 **P**（逻辑处理器）的 **M**（操作系统线程）上。P 有本地队列，空闲时可以从其他队列窃取工作。`GOMAXPROCS` 约束并行执行 Go 代码的能力。

两个查询都要等待数据库 50ms，各自实际计算只有 2ms。即使只有一个 P，第一个查询等待时，另一个也可以发出请求，两段等待重叠。若工作换成两次各 50ms 的纯计算，一个 P 就需要先后完成约 100ms 的计算。这解释了为什么增加协程数有时能提高吞吐，有时只会拉长排队时间。

## 阻塞 I/O、非阻塞 I/O 与 Linux epoll

Linux 的 epoll 维护关注的文件描述符集合，就绪时批量返回事件。对支持轮询的网络连接，Go 的 netpoller 让等待 I/O 的协程挂起，运行时可以调度其他工作。一次等待的开销与就绪事件数量有关，注册和删除也有成本。

阻塞读取在没有数据时会让调用线程等待。非阻塞读取可以立刻返回 EAGAIN，表示暂时无数据。反复重试会空耗 CPU。epoll 允许一个线程等待一批连接的就绪通知，事件到来后才重新读取。通知也可能意味着对端已关闭，读取者仍要检查返回字节数和错误。

## 受控并发 · Worker Pool 与 Context 取消

设数据库最多给批任务 8 条连接。一次提交 1000 个订单时，只启动 8 个工作协程，每个协程取出一项、完成、再取下一项。输入通道设为 16 只能限制等待接收的数量，正在运行的任务数由工作协程数决定。单独给通道加缓冲并不能限制已经启动的 goroutine。

下面的代码针对已经放进内存的一批任务，所以通道按整批长度分配并在启动 Worker 前填满。并发上限由 concurrency 控制。若改为读取持续到达的任务，要先启动消费者，再让生产者向小缓冲通道发送。否则生产者会在缓冲区装满时卡住，根本执行不到启动消费者的代码。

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
					return // 上游超时或取消，选中取消分支后退出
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

本例只保存第一个错误，遇错的 Worker 会退出，其他 Worker 仍可继续。若希望首错即通知所有任务停止，可使用带取消的派生 Context，或给 errgroup 设置并发上限。取消和任务同时就绪时 select 可能选择任一分支，因此 handleJob 也要响应取消。

## 容易忽略的细节

- 在发送与接收处都考虑取消。阻塞的数据库调用也要传入 Context。试着传入一个已取消的 Context，检查工作池是否按预期退出。
- 记录容器 CPU 配额、运行时版本与实际 GOMAXPROCS，再解释调度延迟。

## 官方参考

- [Go · 竞态检测](https://go.dev/doc/articles/race_detector)
