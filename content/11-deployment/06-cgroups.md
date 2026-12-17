---
id: cgroups
title: cgroup 限额与 CPU 节流
summary: 主机 CPU 使用率低，容器为什么仍出现规则性的延迟尖峰？
---

## 看容器自己的配额

Linux cgroup v2 的 `cpu.max` 由“配额（quota）”和“周期（period）”两部分组成，单位都是微秒（`1000000` 微秒 = `1` 秒）。例如 `50000 100000` 表示每 `100ms` 周期内，该容器内所有线程累计只能使用 `50ms` 的 CPU 时间（即 0.5 核）。多线程并发时，可能在周期前 `25ms` 就把额度用完，随后整个容器会被内核挂起，必须等到下一个 `100ms` 周期开始才能继续运行。

同样，容器内存上限覆盖的范围也**远大于 Go 运行时的堆（Heap）**：总内存用量 ≈ **Go 堆内存 + Goroutine 栈 + 运行时元数据/C 内存 + 内核为容器计入的 Page Cache（文件缓存）**。只有理解这两者的口径，才不会误判延迟尖峰和 OOM。

对照两组现象排查：若宿主机整体 CPU 只有 30%，容器 `cpu.stat` 却显示十个周期里有九个发生节流（throttled），说明容器 CPU 配额限制了突发计算；若节流极少而请求仍长时间排队，应继续排查锁竞争、数据库慢查询或连接池等待。注意不要把累计的 `throttled_usec` 直接等同于某单次请求的延迟。

## 动手验证：限额实验与 CPU 节流观测

直接启动一个带 CPU 与内存硬限额的容器，读取 cgroup v2 统计文件并验证单位换算：

```sh 在 Docker 容器中观察 cgroup v2 限额与统计
# 启动一个限制为 0.5 核 CPU、128MB 内存的临时容器，制造短时 CPU 并发后查看 cgroup 文件
docker run --rm --cpus=0.5 --memory=128m alpine sh -c '
  yes >/dev/null & yes >/dev/null &
  sleep 2
  kill %1 %2 2>/dev/null
  echo "=== cpu.max ===" && cat /sys/fs/cgroup/cpu.max
  echo "=== cpu.stat ===" && cat /sys/fs/cgroup/cpu.stat
  echo "=== memory.current & memory.events ==="
  cat /sys/fs/cgroup/memory.current
  cat /sys/fs/cgroup/memory.events
'
```

在支持 cgroup v2 的环境下，你会看到类似下面的 `cpu.stat` 输出（单位为微秒 `usec`）：

```text cpu.stat 示例输出与换算
nr_periods 21         # 经过的 100ms 调度周期数（约 2.1 秒）
nr_throttled 19       # 其中被触发限流挂起的周期数（19 / 21 ≈ 90% 周期被节流）
throttled_usec 2850000 # 累计被节流等待的微秒数 = 2850 ms = 2.85 秒（多线程等待累加）
```

观察内存时需区分“可回收的 Page Cache”与“匿名页（RSS/堆）”：接近 `memory.max` 时内核会先尝试回收 Page Cache，仍不够才会触发 OOM Killer（可在 `memory.events` 的 `high`、`oom` 和 `oom_kill` 计数中确认）。

## 容易忽略的细节：Go `GOMAXPROCS` 与 CPU quota 错配

Go 程序启动时默认把 `GOMAXPROCS` 设为**宿主机的逻辑 CPU 核数**（在 Go 1.25 之前不会自动读取容器 cgroup 配额）。假设宿主机有 16 核，而容器只分到了 `--cpus=0.5`：

- Go 调度器会同时开启 16 个逻辑处理器 `P` 并发抢占 CPU；
- 每 `100ms` 只有 `50ms` 总额度，16 个线程并发只需 **`50ms / 16 ≈ 3.1ms`** 就会耗尽本周期配额，剩下的 **`96.9ms`** 全组进程被强制冻结等待下个周期！
- 表现为平均 CPU 使用率并不高，接口 P99 延迟却呈现周期性 `100ms` 阶梯毛刺。

排查或上线 Go 容器时，若运行环境使用旧于 Go 1.25 的版本，应显式配置 `GOMAXPROCS` 环境变量或引入 `go.uber.org/automaxprocs` 自动对齐 cgroup CPU 配额；升级至 Go 1.25+ 则可原生感知容器 CPU 限额。

## 独立练习

若 `cpu.max` 为 `50000 100000`，两条计算线程同时满速跑，理想情况下最快多久会用完一个周期预算？容器退出码为 `137` 时，如何区分是被 `memory.max` OOM 杀掉还是外部 `kill -9`？

## 参考解答

`50000 / 100000` 相当于半核，两条线程各跑约 `25ms` 即可耗尽当期 `50ms` 预算，剩下 `75ms` 将被内核节流挂起。要区分 `137` 原因，需核对容器运行事件（如 `docker inspect` 的 `State.OOMKilled`）、宿主机 `dmesg -T | grep -i oom` 以及运行中 `memory.events` 的 `oom_kill` 增量，不能仅凭退出码下结论。

## 官方参考

- [Linux Kernel · cgroup v2 控制组文档](https://docs.kernel.org/admin-guide/cgroup-v2.html)
- [Docker · 容器资源限制参数](https://docs.docker.com/engine/containers/resource_constraints/)
