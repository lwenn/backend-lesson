---
id: '6.1'
title: 容器底层原理
summary: 剥开 Docker 外壳，理解 Linux Namespace 隔离、Cgroups 资源限制与 UnionFS 联合文件系统。
---

## 容器不是虚拟机，而是受限的 Linux 进程

虚拟机（VM）通过 Hypervisor 虚拟化整套硬件并运行独立 Guest OS，启动需数十秒、内存开销大。Docker 容器直接共享宿主机 Linux 内核，本质上是一个被三大内核技术包裹的普通进程：

1. **Namespace（命名空间）**：实现视图隔离（PID 进程树、NET 独立网卡与端口、MNT 文件系统挂载点、UTS 主机名）。

2. **Cgroups（控制组）**：限制进程可使用的物理资源上限（CPU 配额、内存上限，超限触发 OOM Killer）。

3. **UnionFS（联合文件系统，如 Overlay2）**：实现镜像的分层只读存储与写时复制（Copy-on-Write），多个容器共享底层镜像层，极大节省磁盘。

## 容易忽略的细节

- 容器内进程以 PID 1 运行，Linux 内核会忽略 PID 1 默认的 `SIGTERM` 信号处理。切勿用 Shell 字符串形式启动（如 `CMD "app"`），必须使用 Exec 数组形式（`CMD ["/app"]`）确保 Go 进程直接作为 PID 1 接收停机信号。

## 官方参考

- [Docker · 启动与依赖](https://docs.docker.com/compose/how-tos/startup-order/)
