---
id: probes
title: 探针设计与故障放大
summary: 数据库短暂不可用，所有 API Pod 为什么同时重启？
---

## 启动、接流量、存活是三种判断

startupProbe 通过前保护慢启动。readiness 决定是否应接收新请求，liveness 判断进程是否需要重启。共享依赖故障通常无法通过重启应用修复。

假设进程启动需要读取字典，启动期间暂时不能处理请求。startupProbe 还未成功时，其他两类探针会等待。运行期间依赖短暂中断，应用可以暂时退出就绪端点并自行恢复。如果把这种外部故障当作进程永久卡死，所有副本会一起重启，重新建立连接反而会增加依赖压力。

## 动手验证

```yaml
# 容器字段，需先实现 /readyz 与 /healthz
startupProbe:
  httpGet: { path: /healthz, port: 8080 }
  periodSeconds: 2
  failureThreshold: 30
readinessProbe:
  httpGet: { path: /readyz, port: 8080 }
  periodSeconds: 5
livenessProbe:
  httpGet: { path: /healthz, port: 8080 }
  periodSeconds: 10
```

示例每两秒检查一次启动状态，连续失败 30 次提供约一分钟启动容忍时间。启动成功后，readiness 周期性检查能否处理关键交易，liveness 只检查适合通过重启恢复的本地异常。分别记录 Ready 和 RESTARTS，前者恢复而后者不变，才符合临时摘流的预期。

## 独立练习

如果只有统计依赖失效，是否应该让整个 API 从端点列表消失？如何验证设计？

## 参考解答

只降级可选接口，避免全局失去容量。用本地可切换的依赖替身分别模拟关键和可选故障，记录 Ready、重启次数、端点数量和业务状态码。

## 官方参考

- [kubernetes.io](https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/)
