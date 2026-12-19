---
id: '7.1'
title: Linux 运维与排错
summary: 掌握服务端高频排错命令（ss/lsof/tcpdump/top/df）、文件描述符调优以及 SSH 与安全组最小权限原则。
---

## 从故障现象选择 Linux 检查命令

从一次具体故障倒推证据。收到 `connection refused`，先确认进程是否存活、目标端口和监听地址是否正确（例如是否只监听了 `127.0.0.1` 而非 `0.0.0.0`）。收到 HTTP `503`，说明入口网关已响应，应继续核对后端连接与就绪状态。若只是接口变慢，先记录故障时间窗，对照 CPU、内存、连接状态与网络抓包，避免把事后采样当作高峰现场。

在自己的 Linux 练习主机上执行以下高频排错命令，注意使用 **`ss -antH`**（`-H` 省略表头行）避免把表头 `State` 一起统计进去：

```bash ops/troubleshoot.sh
# 1. 查看端口监听与进程 PID（替代老旧的 netstat）
ss -tulpn | grep 8080

# 2. 统计各 TCP 状态连接数（-H 去掉表头，快速发现 TIME_WAIT / CLOSE_WAIT 异常）
ss -antH | awk '{print $1}' | sort | uniq -c | sort -rn

# 3. 查看指定进程打开的文件与网络连接（排查 FD 泄漏或 (deleted) 文件）
sudo lsof -p "$PID" | head -n 30

# 4. 抓包排查 HTTP/TCP 通信细节（如确认是否丢包、超时或被 RST）
sudo tcpdump -i lo port 8080 -nn -c 20

# 5. 实时观察 CPU 负载、单核瓶颈与内存占用（交互界面按 1 看各核，P 按 CPU 排，M 按内存排）
top -H -p "$PID"   # 或使用更直观的 htop

# 6. 检查内存与 OOM Killer 击杀记录（磁盘与 inode 排查见上一节 df -h && df -i）
free -m && dmesg -T | grep -i oom
```

## 文件描述符调优与最小权限原则

服务端高并发下经常遇到 `accept: too many open files` 或建立数据库连接失败，本质是单个进程持有的 socket 与文件描述符数量触及上限。先区分连接泄漏与真实并发增长，再同时核对系统级与服务级上限：

- **查看与临时调整（Shell 会话）**：用 `ulimit -n` 查看当前终端的软限制（`ulimit -Hn` 看硬限制）；只对当前 Shell 启动的子进程生效，不能自动覆盖 `systemd` 托管的后台服务。
- **服务级持久化（systemd）**：在 unit 文件的 `[Service]` 段显式配置 `LimitNOFILE=65536`（详见下一节），并检查 `/etc/security/limits.conf` 或内核总句柄上限 `/proc/sys/fs/file-max`。
- **目录与进程权限**：终端里当前用户能打开配置文件，只能证明当前用户有权限。排查权限问题时，必须核对服务进程的运行用户（`ps -o user -p "$PID"`），并沿路径逐级检查父目录的 `x`（进入目录）权限。
- **SSH 与安全组最小权限**：禁止直接用 `root` 密码登录公网机器，改用普通运维账号 + SSH 公钥认证（在 `/etc/ssh/sshd_config` 设置 `PermitRootLogin no` 与 `PasswordAuthentication no`）；云主机安全组仅对公网开放必要入口端口（如 `80`/`443`），数据库 `5432`、Redis `6379` 与 SSH `22` 仅限内网或固定跳板机 IP 段访问。

## 容易忽略的细节

- 排查 `CLOSE_WAIT` 持续堆积时，问题通常在**本端应用程序收到对方 FIN 后未及时调用 `Close()`**（例如 HTTP 响应体 `resp.Body.Close()` 漏调或连接池泄漏），而不是网络丢包。
- 进程持续向本地文件写日志会挤占同分区的数据库空间；按日估算未压缩日志体积与保留天数（例如每天 2 GB × 7 天 ≈ 14 GB），配置轮转后务必主动触发一次验证空间确实回落。

## 官方参考

- [Linux man-pages · ss 网络套接字统计](https://man7.org/linux/man-pages/man8/ss.8.html)
- [Linux man-pages · lsof 打开文件排查](https://man7.org/linux/man-pages/man8/lsof.8.html)
- [OpenSSH · 服务端安全配置](https://man.openbsd.org/sshd_config)
