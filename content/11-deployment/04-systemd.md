---
id: systemd
title: 用 systemd 管理单机服务
summary: 在单机上如何让 GoTicket 随系统启动并控制异常重启？
---

## 把运行条件写成声明

服务以前台进程运行，使用专用低权限账户、绝对路径和固定工作目录。失败时带间隔重试，停止超时 `TimeoutStopSec` 应大于应用的优雅关闭等待时间，留出摘流和清理连接的预算。

`systemd` 根据 unit 文件启动应用，跟踪主进程并记录退出状态。如果应用自行调用 `daemon` 转入后台，服务管理器容易失去主进程句柄而误判服务已停止。让 Go 程序保持前台运行、日志直接写到标准输出（`stdout`/`stderr`），管理器就能统一接管启停、失败重启与 `journald` 日志轮转。

## 动手验证

先创建专用的无登录权限系统用户、程序目录与受保护的环境变量文件，再编写 unit 文件并加载运行：

```sh 1. 准备低权限用户与环境文件
# 创建无交互 Shell 的系统用户 goticket
sudo useradd -r -s /usr/sbin/nologin goticket
sudo mkdir -p /opt/goticket /etc/goticket
sudo chown -R goticket:goticket /opt/goticket

# 写入敏感配置，仅允许 root 与 goticket 用户读取
sudo tee /etc/goticket/api.env >/dev/null <<'EOF'
PORT=8080
DATABASE_URL=postgres://goticket:secret123@127.0.0.1:5432/goticket?sslmode=disable
EOF
sudo chown root:goticket /etc/goticket/api.env
sudo chmod 0640 /etc/goticket/api.env
```

接着创建 `/etc/systemd/system/goticket.service`（包含文件描述符限额 `LimitNOFILE` 与环境文件引用）：

```ini /etc/systemd/system/goticket.service
[Unit]
Description=GoTicket API
After=network-online.target
Wants=network-online.target

[Service]
User=goticket
Group=goticket
WorkingDirectory=/opt/goticket
EnvironmentFile=/etc/goticket/api.env
ExecStart=/opt/goticket/api
Restart=on-failure
RestartSec=5
TimeoutStopSec=30
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
```

完成配置后，用以下命令校验语法、重载配置、设置开机自启并实时追踪服务日志：

```sh 2. 校验、启停与日志排查
# 检查 unit 语法与路径
sudo systemd-analyze verify /etc/systemd/system/goticket.service

# 重载 unit 定义并立即启动（同时开启开机自启）
sudo systemctl daemon-reload
sudo systemctl enable --now goticket

# 查看运行状态、PID 与最近日志；升级二进制后重启
sudo systemctl status goticket
sudo systemctl restart goticket

# 实时跟踪标准输出日志（排查连续重启时的首次报错）
sudo journalctl -u goticket -f
```

`WorkingDirectory` 决定程序读取相对路径时的起点，`EnvironmentFile` 让敏感配置与 unit 文件分离。如果日志每隔五秒就重复出现同样的报错，通常说明进程处于重启循环，应使用 `journalctl -u goticket -n 50` 往前翻看**第一次启动失败**的根因。

## 独立练习

用 `systemd-analyze verify` 检查 unit 文件。若数据库还未就绪，`After=network-online.target` 能保证 API 首次连接数据库一定成功吗？

## 参考解答

不能。`After=` 只声明本机 systemd 单元之间的启动先后顺序，并不探测远程（甚至本机）数据库服务是否真正完成初始化并能接受 SQL 查询。应用自身仍需实现带超时与退避预算的连接重试或就绪探测，并用 `journalctl -u goticket` 查看连续失败的首个原因。

## 官方参考

- [systemd · Service 单元配置手册](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)
- [systemd · journalctl 日志查询](https://www.freedesktop.org/software/systemd/man/latest/journalctl.1.html)
