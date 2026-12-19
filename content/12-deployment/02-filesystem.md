---
id: filesystem
title: 文件系统、挂载与日志轮转
summary: 日志文件已经被轮转，磁盘占用却没有下降。
---

## 目录项与打开文件分离

Linux 文件系统把“文件名”与“文件内容”分开存放：目录里保存的是指向 `inode` 的目录项（dentry），而进程打开文件后，进程描述符表（`fd`）通过内核打开文件表指向同一个 `inode`。只要仍有进程持有打开的文件描述符，删掉目录项后内核也不会回收该 `inode` 对应的磁盘数据块。

```text 目录项、进程 fd 与 inode 的引用关系
目录树路径                         内核打开文件对象
  /var/log/api.log (dentry) ──┐
                              ├──▶ [ inode #4821 ] ──▶ [ data blocks ]
  进程 fd 3 ──▶ 打开文件表项 ──┘        引用计数: dentry + fd
                                   rm 仅删 dentry，fd 未关则块不释放
```

文件名只是目录里指向文件的一个入口，进程开始写日志后持有的是打开的 `inode` 引用。若日志轮转工具只把 `api.log` 改名或删掉并新建同名文件，已运行的服务进程仍会继续向旧的 `inode` 写入数据，导致新文件为空、磁盘占用却持续上涨。此外，若日志路径与期望检查的路径位于不同挂载点，或文件数耗尽了 `inode` 配额，也会出现空间统计异常或无法创建新文件。

## 动手验证：复现“文件已删但空间不释放”

在 Linux 实验机执行以下脚本，观察一个后台进程在文件被 `rm` 后如何继续占用磁盘空间，以及不同轮转方式的差异：

```sh 复现 deleted 文件占用磁盘与清理检查
# 1. 创建约 50MB 临时文件并用后台进程持续持有打开句柄（仅限 Linux /proc 观察）
dd if=/dev/zero of=/tmp/demo.log bs=1M count=50 status=none
tail -f /tmp/demo.log >/dev/null &
DEMO_PID=$!

# 2. 删除目录项，对比 df 与 du
rm /tmp/demo.log
df -h /tmp
du -sh /tmp
ls -l /proc/$DEMO_PID/fd | grep deleted

# 3. 关闭持有句柄的进程后，空间立即回收
kill "$DEMO_PID"
```

`df` 统计整个已挂载文件系统的块分配情况，`du` 则从目录树遍历仍可达的文件路径，因此出现 **`df` 已涨而 `du` 很小** 时，高度怀疑存在 `(deleted)` 未关闭句柄。排查磁盘写满故障时，还应配合 `df -i` 确认是否耗尽了可用 `inode`。

| 日志轮转策略 | 工作机制 | 优点 | 需要注意的风险 |
| --- | --- | --- | --- |
| `create + signal` | 轮转器把旧文件改名并创建新文件，随后向进程发信号（如 `SIGUSR1`）触发重新打开日志 | 切换原子、**几乎不丢日志** | 需要应用配合处理重开信号（如 Nginx 支持 `USR1`，或使用独立采集代理） |
| `copytruncate` | 先把原文件内容复制成归档文件，再将原文件 `truncate` 清空长度 | 无需修改应用程序、不用发信号 | 复制与截断之间存在微小时间窗，高并发写日志时**可能丢失少量日志** |

## 独立练习

如果 `df` 显示卷满、`du` 却很小，应优先验证什么？为什么只重命名日志文件也不够？

## 参考解答

先确认 `df` 与 `du` 检查的是同一个挂载点，再用 `lsof +L1` 或 `ls -l /proc/$PID/fd | grep deleted` 查找已被删除但仍被进程打开的旧文件。重命名不改变进程已打开文件描述符指向的 `inode`。应让进程支持信号重开日志、采用 `logrotate` 配合测试，或更简单地将日志直接写到标准输出（`stdout`），交由 `systemd`（`journald`）或容器运行时统一轮转。

## 官方参考

- [Linux man-pages · unlink 系统调用](https://man7.org/linux/man-pages/man2/unlink.2.html)
- [Linux man-pages · logrotate 配置说明](https://man7.org/linux/man-pages/man8/logrotate.8.html)
