---
id: systemd
title: 用 systemd 管理单机服务
summary: 在单机上如何让 GoTicket 随系统启动并控制异常重启？
---

## 把运行条件写成声明

服务以前台进程运行，使用专用低权限账户、绝对路径和固定工作目录。失败时带间隔重试。停止超时应覆盖应用的摘流、等待和资源清理预算。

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

## 独立练习

用 systemd-analyze verify 检查文件。数据库未就绪时，After=network.target 能保证数据库连接成功吗？

## 参考解答

不能，启动顺序只能表示管理器管理的单元关系。应用需有带预算的连接重试或就绪状态，并用 journalctl -u goticket 查看连续失败的首个原因。

## 官方参考

- [www.freedesktop.org](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)
