---
id: '7.1'
title: Linux 运维与排错
summary: 掌握服务端高频排错命令（ss/lsof/tcpdump/top/df）、文件描述符调优以及 SSH 与安全组最小权限原则。
---

## 线上排错黄金命令集

当线上服务响应变慢、端口冲突或连接异常时，需在 1 分钟内通过 Linux 原生工具定位瓶颈：

```bash ops/troubleshoot.sh
# 1. 查看端口监听与进程 PID（替代老旧的 netstat）
ss -tulpn | grep 8080

# 2. 统计各 TCP 状态连接数（快速发现 TIME_WAIT / CLOSE_WAIT 异常）
ss -ant | awk '{print $1}' | sort | uniq -c | sort -rn

# 3. 抓包排查 HTTP/TCP 通信细节（如确认是否丢包或被 RST）
sudo tcpdump -i lo port 8080 -nn -c 20

# 4. 检查磁盘空间（df）与 inode 耗尽（海量小文件导致磁盘有空间却写不进）
df -h && df -i

# 5. 检查内存与 OOM Killer 击杀记录
free -m && dmesg -T | grep -i oom
```

## 访问权限与资源限制

只在自己的实验主机检查。使用低权限用户和密钥登录，保留可用的恢复入口。只开放需要的服务，按进程实际 FD 用量和系统资源设置上限。

## 容易忽略的细节

- 日志未配置轮转（`logrotate`）会写满根目录磁盘，导致数据库宕机且 SSH 无法登录。务必为所有落盘日志配置按大小/天数自动切割。

## 官方参考

- [Go · 诊断工具](https://go.dev/doc/diagnostics)
