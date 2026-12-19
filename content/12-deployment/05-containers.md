---
id: '6.1'
title: 容器底层原理
summary: 剥开 Docker 外壳，理解 Linux Namespace 隔离、Cgroups 资源限制与 UnionFS 联合文件系统。
---

## 从 Linux 进程理解容器隔离

在 Linux 上启动 GoTicket 容器，实际运行的仍然是宿主机内核调度的普通进程，容器并不是一台独立的轻量级虚拟机。镜像提供应用与运行所需的文件系统视图，容器运行时通过内核的 **Namespace**、**Cgroups** 与 **OverlayFS** 为这个进程搭起隔离边界与资源规则。

**1. Namespace 决定进程“能看见什么”。** 内核提供了 6 类核心命名空间，把进程树、网络栈、挂载点等全局资源按组隔离开来。例如在各自的 PID 命名空间里，两个容器都会认为自己是 1 号进程，但宿主机视角下它们只是两个普通 PID；各自的网络命名空间也让它们都能绑定容器内的 `:8080` 而不互相冲突。

| Namespace | 隔离的资源视图 | 在 GoTicket 容器中的体现 |
| --- | --- | --- |
| `pid` | 进程编号树 | 容器内只能看到自己和子进程，主进程通常是 PID `1` |
| `net` | 网卡、IP、端口表、路由与防火墙规则 | 每个容器有独立回环网卡 `lo`，互不抢占 `:8080` 端口 |
| `mnt` | 文件系统挂载点与根目录视图 | 容器内的 `/` 切换到镜像根文件系统，看不到宿主机文件 |
| `ipc` | System V IPC 与 POSIX 消息队列 | 不同容器间的共享内存段相互隔离 |
| `uts` | 主机名（hostname）与域名 | 每个容器拥有独立主机名（默认即容器短 ID） |
| `user` | UID / GID 映射表（按需启用） | 可把容器内的 UID 0 映射为宿主机普通非特权用户 |

**2. Cgroups 决定进程“能用多少资源”。** 即使视图完全隔离，所有容器依然共享同一块宿主机 CPU 与内存。控制组（Control Groups）按层级为进程组设定 CPU 时间配额与内存上限（下一节详解）：达到 CPU 限额时进程会被短暂暂停调度（节流），内存突破硬上限时内核会优先触发组内 OOM Killer，而不是拖垮整台宿主机。

**3. OverlayFS 决定文件“读写落在哪里”。** 容器镜像由多层只读目录（`LowerDir`）叠加而成。容器启动时，运行时只额外挂载一层极薄的可写层（`UpperDir`），通过 `Merged` 视图统一呈现给进程，采用写时复制（Copy-on-Write）策略：

```text OverlayFS 分层视图与写时复制
容器内进程看到的统一视图 (Merged)
  /app/server   /etc/config.yaml   /var/log/app.log
       ▲               ▲                  ▲
───────┼───────────────┼──────────────────┼──────────
  [ UpperDir (可写层，随容器删除而销毁) ]  写入 /var/log/app.log；
       │               ▲                   改写配置时先从下层复制到此层
───────┼───────────────┴──────────────────┼──────────
  [ LowerDir (只读镜像层，多个容器共享) ]  /app/server, /etc/config.yaml
```

因此，多个相同镜像的容器可以共享同一份只读镜像层，启动几乎秒级完成；而需要跨容器持久化保存的数据库文件，绝不能留在会随容器销毁的 `UpperDir` 中，必须挂载到独立数据卷。

## 动手验证：对比容器内与宿主机 PID

用两个终端或两条命令观察“容器内的 PID 1”与“宿主机里的真实进程号”（在支持 Docker 的 Linux 主机执行；若在 macOS 运行 Docker Desktop，宿主机进程位于 Linux 虚拟机内，可通过 `docker top` 查看）：

```sh 观察 Namespace 中的 PID 视图差异
# 1. 启动一个后台睡眠容器，打印容器内部视角看到的进程列表
docker run -d --name gt-ns-demo alpine sleep 300
docker exec gt-ns-demo ps -ef

# 2. 在宿主机视角查看同一个进程（Linux 主机也可用 ps -ef | grep "sleep 300"）
docker top gt-ns-demo

# 3. 清理实验容器
docker rm -f gt-ns-demo
```

执行后可以看到，`docker exec` 输出里 `sleep 300` 的 PID 是 `1`；而在 `docker top`（宿主机内核视角）下，同一进程的 PID 是一个普通的较大数字。如果停止容器，Docker 会向容器里的 PID 1 发送 `SIGTERM`，等待默认 10 秒宽限期后再发 `SIGKILL`。

## 容易忽略的细节

- 容器主进程作为 PID 1 时，内核不会为它附加普通进程的默认信号处理行为；若启动命令外层套了一层 Shell 脚本（如 `sh -c "./server"`），`SIGTERM` 可能只送到 `sh` 而不会传给 Go 进程，导致每次 `docker stop` 都白白卡满 10 秒被强杀。编写启动命令时，应直接执行二进制文件，或在包装脚本末尾使用 `exec ./server` 让 Go 进程替换脚本成为 PID 1。
- 在 Go 程序里显式监听 `SIGTERM` 并实现请求摘流与资源清理，配合本地未完成请求验证[优雅关闭](#read/shutdown)。若服务总在宽限期结束时才退出，优先检查后台 goroutine 或长连接是否卡住了退出流程。

## 官方参考

- [Linux man-pages · Namespaces 机制概览](https://man7.org/linux/man-pages/man7/namespaces.7.html)
- [Linux Kernel · OverlayFS 文件系统文档](https://docs.kernel.org/filesystems/overlayfs.html)
- [Docker · 容器运行时与信号停止](https://docs.docker.com/reference/cli/docker/container/stop/)
