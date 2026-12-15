---
id: linux-process
title: Linux 进程、信号与退出码
summary: API 在终端里能跑，交给进程管理器却不断重启。
---

## 从父进程观察

启动目录、用户、环境和继承的文件描述符决定程序能访问哪些资源。进程正常返回会提供退出码，被信号终止时运行环境可能显示 128 加信号编号。

## 动手验证

```sh
# PID 为本地 API 的进程号
ps -p "$PID" -o pid,ppid,user,stat,etime,comm
readlink /proc/$PID/cwd
cat /proc/$PID/limits | head
```

## 独立练习

看到容器退出码 137 可以直接断定内存不足吗？怎样确认程序读到了预期配置？

## 参考解答

137 常对应 SIGKILL，也可能来自超时强制终止。核对容器终止原因、内存事件和时间线。程序启动时输出配置来源、版本和校验结果，避免打印秘密。

## 官方参考

- [man7.org](https://man7.org/linux/man-pages/man7/signal.7.html)
