---
id: discovery
title: 服务发现与租约过期
summary: 一个 Worker 进程已经退出，为什么调用方还拿到它的地址？
---

## 控制面传播有延迟

实例注册带租约的端点，定期续约。客户端先取完整快照及修订号，再从下一修订观察增量。断线太久时历史可能已经压缩，需要重新获取快照。

## 动手验证

```sh
# 在本地空白 etcd 实验集群执行，需要 jq
etcdctl put /demo/tickets/a 127.0.0.1:8080
snapshot=$(etcdctl get /demo/tickets/ --prefix -w json)
rev=$(printf '%s' "$snapshot" | jq -r .header.revision)
# 模拟快照完成后、监听开始前发生的删除
etcdctl del /demo/tickets/a
etcdctl watch /demo/tickets/ --prefix --rev="$((rev+1))"
# 看到 DELETE 后按 Ctrl+C
```

## 独立练习

若先读取列表，再从当前最新位置监听，中间发生一次删除，会看到什么？

## 参考解答

可能永久保留已删除地址。按修订衔接并周期核对快照。租约有效也只说明续约还在进行，业务就绪和实际调用错误仍需单独判断。

## 官方参考

- [etcd.io](https://etcd.io/docs/v3.6/learning/api/)
