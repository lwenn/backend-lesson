---
id: '1.2'
title: 并发模型与 I/O 机制
summary: 从 C10K 问题出发，对比 BIO、NIO、select/poll 与 Linux epoll 多路复用原理，并用有界 Worker Pool 守住下游并发上限。
---

## 从 C10K 问题看四种网络 I/O 模型演进

早期的服务器（C10K 时代之前）遇到一个大难题：**一台机器如何同时服务 10,000 个在线连接？** 如果为每个连接分配一个操作系统线程，光线程默认栈（几 MB）和内核上下文切换就能把内存与 CPU 吃干抹净。

解决这个问题的核心，是把“等网络数据到达”和“真正处理数据”分开。看四种 I/O 模型的演进：

```text 从 BIO 到 epoll 的演进对比
1. 阻塞 I/O (BIO):
   1 个连接 = 1 条 OS 线程死等 Read() ──▶ 1 万连接需要 1 万条线程，切换开销爆炸！

2. 非阻塞轮询 (NIO):
   单线程不断挨个问 1 万个 FD "有数据了吗?" ──▶ 9999 个返回 EAGAIN，死循环空耗 100% CPU！

3. select / poll (早期多路复用):
   把 FD 集合打包传给内核一次询问，但有两大致命伤:
   - select 默认有 1024 个 FD 上限；
   - 每次调用都要把全量 FD 从用户态拷贝到内核态，返回后还得 O(N) 挨个遍历哪个就绪了！

4. Linux epoll (macOS 对应 kqueue):
   ┌── 内核用红黑树长期保存关心的 FD（增删 O(log N)，不再每次全量拷贝！）
   └── 网卡收到数据触发回调，只把【真正就绪】的 FD 放进就绪链表
       epoll_wait 每次只返回就绪那几十个连接，时间复杂度近乎 O(1)！
```

`epoll` 通知就绪还有两种触发模式（了解即可，Go 运行时默认使用更高效的边缘触发配合非阻塞循环读）：
- **水平触发（LT，Level Triggered）**：只要缓冲区里还有未读完的数据，下次 `epoll_wait` 还会继续提醒你（稳妥不易漏）。
- **边缘触发（ET，Edge Triggered）**：只在状态变化（如无数据变有数据）那一下提醒一次，要求应用必须循环 `Read` 直到返回 `EAGAIN` 为止。

## 受控并发 · Worker Pool 与 Context 取消

虽然借助底层 `epoll` 和 Goroutine（详见[模块一 GMP](#read/scheduler)）我们能轻松同时挂起几万个连接，但**下游数据库允许的并发连接数是硬上限**（例如只给批任务分配 8 条连接）。如果一次来 1000 个任务直接并发开 1000 个 Goroutine 去抢数据库，连接池会瞬间爆掉。

工程上使用**固定数量 Worker Pool（有界工作池）**控制真实并发数。切记：**给 Channel 加缓冲容量（如 `make(chan int, 16)`）只限制“排队长度”，真正决定同时执行多少个任务的，是启动了几个 Worker 协程**。

```go main.go
package main

import (
	"context"
	"fmt"
	"sync"
	"time"
)

func handleJob(ctx context.Context, id int) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(30 * time.Millisecond): // 模拟一次受控的数据库/网络耗时
		return nil
	}
}

// ProcessBatch 使用固定数量 Worker 并发处理任务，支持 Context 超时取消
func ProcessBatch(ctx context.Context, jobs []int, concurrency int) error {
	if concurrency < 1 {
		return fmt.Errorf("invalid concurrency")
	}
	// 本批任务已全在内存，可先按长度建队列填满并关闭；若改为流式到达任务，必须先起消费者再入队！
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
					return // 优先感知取消退出
				case job, ok := <-jobCh:
					if !ok {
						return // 所有任务已处理完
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

func main() {
	jobs := make([]int, 20)
	for i := range jobs {
		jobs[i] = i + 1
	}

	// 1. 4 个 Worker 处理 20 个各耗时 30ms 的任务：约 150ms 全部完成
	start := time.Now()
	fmt.Println("normal:", ProcessBatch(context.Background(), jobs, 4), "elapsed:", time.Since(start))

	// 2. 传入 50ms 短超时，验证工作池会及时中止未开始任务
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	fmt.Println("timeout:", ProcessBatch(ctx, jobs, 4))
}
```

保存为 `main.go` 即可直接 `go run main.go` 运行。若业务要求“只要任意 1 个子任务失败就立即中止其余所有 Worker”，可以把 `ctx` 包装为 `context.WithCancel`，或使用标准扩展库 `golang.org/x/sync/errgroup` 的 `WithContext` + `g.SetLimit(concurrency)`。

## 容易忽略的细节

- 在 `select` 中，当 `ctx.Done()` 与 `jobCh` 同时就绪时，Go 会随机挑选分支进入，因此 `handleJob` 内部本身也必须接收并响应 `ctx`（例如传给数据库 `QueryContext`），才能真正避免无效执行。
- 容器环境内同时关注宿主机分配的 CPU 配额与实际 `GOMAXPROCS`，避免计算与调度争用。

## 官方参考

- [Linux man-pages · epoll(7) I/O 事件通知机制](https://man7.org/linux/man-pages/man7/epoll.7.html)
- [Go · sync/errgroup 受控并发扩展包](https://pkg.go.dev/golang.org/x/sync/errgroup)
