---
id: cgroups
title: cgroup 限额与 CPU 节流
summary: 主机 CPU 使用率低，容器为什么仍出现规则性的延迟尖峰？
---

## 看容器自己的配额

cgroup v2 的 cpu.max 通常包含配额和周期。多线程可能提前耗完当期额度，随后等下一周期。内存上限覆盖的范围也大于 Go 堆。

## 动手验证

```sh
# 在已隔离的 cgroup v2 容器里观察
cat /sys/fs/cgroup/cpu.max
cat /sys/fs/cgroup/cpu.stat
cat /sys/fs/cgroup/memory.current
cat /sys/fs/cgroup/memory.events
```

## 独立练习

若 cpu.max 为 50000 100000，两条计算线程同时满速，理想情况下多久可能用完一个周期预算？

## 参考解答

总额度相当于半核，两条线程约 25ms 即可用完。比较 nr_throttled 与 throttled_usec 在同一窗口的增量，结合请求分位数验证，不能把机器整体空闲当成容器可用。

## 官方参考

- [docs.kernel.org](https://docs.kernel.org/admin-guide/cgroup-v2.html)
