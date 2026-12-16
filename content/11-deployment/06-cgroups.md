---
id: cgroups
title: cgroup 限额与 CPU 节流
summary: 主机 CPU 使用率低，容器为什么仍出现规则性的延迟尖峰？
---

## 看容器自己的配额

cgroup v2 的 cpu.max 通常包含配额和周期。多线程可能提前耗完当期额度，随后等下一周期。内存上限覆盖的范围也大于 Go 堆。

假设 cpu.max 是 `50000 100000`，表示每 100ms 的周期内可使用总计约 50ms 的 CPU 时间。两个线程并行运行各 25ms 就可能耗尽当期额度。即使宿主机还有其他空闲核心，这个组内的新请求也可能要等到下个周期。

对照两组数据。若宿主机 CPU 只有 30%，容器每十个周期却有九个周期发生节流，仍可能是容器配额约束了突发计算。若节流很少、请求却长时间排队，应继续检查锁和连接池。不要将 throttled_usec 直接当作某一次请求的延迟。

## 动手验证

```sh
# 在已隔离的 cgroup v2 容器里观察
cat /sys/fs/cgroup/cpu.max
cat /sys/fs/cgroup/cpu.stat
cat /sys/fs/cgroup/memory.current
cat /sys/fs/cgroup/memory.events
```

在使用 cgroup v2 的测试容器里，对同一负载间隔采样两次。cpu.max 第一项为 max 表示这一层没有写死配额。比较 nr_periods、nr_throttled 和 throttled_usec 的增量，再对齐延迟波动。内存问题另看 memory.events 中的 high、oom 和 oom_kill，不能只从退出码推断原因。

## 独立练习

若 cpu.max 为 50000 100000，两条计算线程同时满速，理想情况下多久可能用完一个周期预算？

## 参考解答

总额度相当于半核，两条线程约 25ms 即可用完。比较 nr_throttled 与 throttled_usec 在同一窗口的增量，结合请求分位数验证，不能把机器整体空闲当成容器可用。

## 官方参考

- [docs.kernel.org](https://docs.kernel.org/admin-guide/cgroup-v2.html)
