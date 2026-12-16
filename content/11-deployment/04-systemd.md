---
id: systemd
title: 用 systemd 管理单机服务
summary: 在单机上如何让 GoTicket 随系统启动并控制异常重启？
---

## 把运行条件写成声明

服务以前台进程运行，使用专用低权限账户、绝对路径和固定工作目录。失败时带间隔重试。停止超时应覆盖应用的摘流、等待和资源清理预算。

systemd 根据 unit 文件启动应用，跟踪主进程并记录它如何退出。若应用自行转入后台，服务管理器可能难以正确跟踪真正的工作进程。让 Go 程序保持前台运行，日志写到标准输出，管理器就能统一处理启动、停止、失败重试和日志收集。

## 动手验证

```ini
# 本地测试机示例，须先建立用户和目录
[Unit]
Description=GoTicket API
After=network.target
[Service]
User=goticket
WorkingDirectory=/opt/goticket
ExecStart=/opt/goticket/api
Restart=on-failure
RestartSec=5
TimeoutStopSec=30
[Install]
WantedBy=multi-user.target
```

保存为 goticket.service 并用 systemd-analyze verify 检查。WorkingDirectory 决定相对路径的起点，ExecStart 指向可执行文件，User 必须能读取配置并执行该文件。RestartSec 只改变失败后的重试间隔。如果日志每隔五秒出现同一条初始化错误，优先检查首次失败的原因。

## 独立练习

用 systemd-analyze verify 检查文件。数据库未就绪时，After=network.target 能保证数据库连接成功吗？

## 参考解答

不能，启动顺序只能表示管理器管理的单元关系。应用需有带预算的连接重试或就绪状态，并用 journalctl -u goticket 查看连续失败的首个原因。

## 官方参考

- [www.freedesktop.org](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)
