---
id: compose-health
title: 依赖就绪与容器网络
summary: 数据库容器已启动，API 首次迁移仍然连接失败。
---

## 端口与就绪分开

同一 Compose 网络内使用服务名和容器端口。容器启动只说明主进程存在，数据库仍可能恢复日志或初始化用户。健康检查应覆盖本服务依赖的必要能力。

## 动手验证

```yaml
# 合并到现有 services 下，服务名需与实际配置一致
postgres:
  healthcheck:
    test: ["CMD-SHELL", "pg_isready -U goticket -d goticket"]
    interval: 5s
    timeout: 3s
    retries: 10
api:
  depends_on:
    postgres:
      condition: service_healthy
```

## 独立练习

pg_isready 成功能否证明表已迁移？运行期间数据库重启，depends_on 能自动修好已有连接吗？

## 参考解答

它只表示能接收连接。将迁移作为独立任务并记录版本，应用启动检查兼容性。运行期重连依靠驱动、连接池和有限退避，准备状态需随依赖变化。

## 官方参考

- [docs.docker.com](https://docs.docker.com/compose/how-tos/startup-order/)
