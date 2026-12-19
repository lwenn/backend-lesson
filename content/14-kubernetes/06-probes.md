---
id: probes
title: 探针设计与故障放大
summary: 数据库短暂不可用，所有 API Pod 为什么同时重启？
---

## 故障放大链条与参数计算

上一课我们已经区分了三大探针的职责：`startupProbe` 保护慢启动阶段，`readinessProbe` 控制是否接收新流量，`livenessProbe` 决定容器是否卡死需要重启。把外部共享依赖（例如 PostgreSQL 或 Redis）的健康检查放进 `livenessProbe`，是生产中最常见的**故障放大**来源：

```text 故障放大链条（误将 DB 放进 liveness）
[ DB 短暂抖动 15 秒 ]
        |
        v
[ 全部 API Pod 的 livenessProbe 连续失败 ]
        |
        v
[ kubelet 同时杀掉并重启全部 API 容器 ]  (旧连接与在途请求全部中断)
        |
        v
[ 全部副本冷启动并同时重建连接池 ]  --->  [ DB 刚恢复又被连接风暴打垮，雪崩循环 ]
```

正确做法是：**`livenessProbe` 只检查进程自身是否存活/无死锁（如极轻量的 `/healthz`）**；如果失去数据库后无法处理业务请求，至多让 `readinessProbe`（`/readyz`）失败摘除流量，依赖恢复后无需重启即可自动回到端点列表。

除了检测逻辑，探针的**五个核心参数**也直接影响误杀率与摘流速度，尤其需要注意 **`timeoutSeconds` 默认只有 `1` 秒**——一旦 Go 进程遭遇短暂 GC 停顿或 CPU 突刺超过 1 秒，连续失败就可能触发非预期重启：

| 参数 | 默认值 | GoTicket API 建议值 | 含义与计算规则 |
| --- | --- | --- | --- |
| `periodSeconds` | 10s | `startup`: 2s / `ready`: 5s / `live`: 10s | 探测间隔周期 |
| `timeoutSeconds` | **1s（极易误杀）** | `ready`: 2s / `live`: 3s | 单次探测超时时间，略高于正常 P99 响应即可 |
| `failureThreshold` | 3 | `startup`: 30 / `ready`: 2 / `live`: 3 | 连续失败多少次才判定失败 |
| `successThreshold` | 1 | `ready`: 1 / `live`: 1 | 失败后连续成功多少次才恢复（`liveness` 必须为 1） |
| `initialDelaySeconds` | 0s | 0s（由 `startupProbe` 接管） | 容器启动后延迟多久开始首次探测 |

由此可以算出明确的**时间预算公式**：
- **最大启动容忍时间** = `startupProbe.periodSeconds × failureThreshold` = `2s × 30 = 60s`。在此之前 `readiness` 与 `liveness` 均处于挂起等待。
- **不就绪摘流时间** = `readinessProbe.periodSeconds × (failureThreshold - 1) + timeoutSeconds` ≈ `5s × 1 + 2s = 7s`（实际还需叠加端点传播时间）。
- **卡死重启判定时间** = `livenessProbe.periodSeconds × failureThreshold` = `10s × 3 = 30s`，足够避开几秒钟的瞬时调度毛刺。

## 动手验证：调优探针清单与观测重启数

将下面按参数表调优后的探针片段配置到容器模板中（前提是进程已实现 `/readyz` 与 `/healthz`）：

```yaml k8s/probes-snippet.yaml
startupProbe:
  httpGet:
    path: /healthz
    port: 8080
  periodSeconds: 2
  timeoutSeconds: 2
  failureThreshold: 30
readinessProbe:
  httpGet:
    path: /readyz
    port: 8080
  periodSeconds: 5
  timeoutSeconds: 2
  failureThreshold: 2
livenessProbe:
  httpGet:
    path: /healthz
    port: 8080
  periodSeconds: 10
  timeoutSeconds: 3
  failureThreshold: 3
```

演练时分别测试“模拟关键依赖中断”和“模拟 `timeoutSeconds: 1` 下的慢响应”。观察 `kubectl get pods -w` 中的 `READY` 与 `RESTARTS` 两列：依赖短暂中断时应当看到 `READY` 变为 `0/1` 并从 `EndpointSlice` 摘除，但 `RESTARTS` 保持为 `0`；依赖恢复后 `READY` 自动变回 `1/1`，全程不发生连接池风暴。

## 独立练习

如果只有非核心的“历史统计推荐”依赖失效，是否应该让整个 API 的 `/readyz` 返回失败并从端点列表消失？如何设计验证方案？

## 参考解答

不应该。非关键路径降级即可，让整个 API 退出就绪会白白丧失核心下单容量。用可切换的依赖替身分别模拟“核心交易库中断”与“可选统计依赖中断”，对比两者的 `READY` 状态、`RESTARTS` 次数、`EndpointSlice` 地址数与核心下单状态码即可验证。

## 官方参考

- [Kubernetes · 配置存活、就绪和启动探针](https://kubernetes.io/zh-cn/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/)
- [Kubernetes · Pod 探针概念](https://kubernetes.io/zh-cn/docs/concepts/workloads/pods/pod-lifecycle/#container-probes)
