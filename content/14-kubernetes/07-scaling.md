---
id: '8.4'
title: 弹性伸缩与防抖配置
summary: 配置 HPA 水平自动扩缩容，理解指标采集、副本估算公式与缩容防抖策略。
---

## HPA 副本估算与防抖配置

配置 **HPA（HorizontalPodAutoscaler）** 后，Kubernetes 控制器会周期性读取指标并按比例自动增减 Deployment 的副本数。以 CPU 利用率为例，控制器对比 Pod **实际 CPU 用量**与容器声明的 **`resources.requests.cpu`**：若某个容器请求 `250m`、实际消耗 `210m`，当前利用率即为 `84%`。当目标利用率为 `70%`、当前有 3 个副本时，估算期望副本数为 `ceil(3 × 84 / 70) = 4`。

仅仅设置目标阈值很容易在流量波动时引发“刚缩下去又立刻扩回来”的**抖动（Flapping）**。`autoscaling/v2` 允许通过 `behavior.scaleDown.stabilizationWindowSeconds` 配置缩容稳定窗口（例如 300 秒）：在这 5 分钟窗口内，控制器会取所有计算出的期望副本数的**最大值**，避免流量短时回落就急着裁掉副本；而 `scaleUp` 通常保留较短的冷却或快速步进策略以承接突发流量：

```yaml k8s/hpa.yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: goticket-api-hpa
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: goticket-api
  minReplicas: 2
  maxReplicas: 20
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 70 # 平均 CPU 超过 70% 自动扩容
  behavior:
    scaleDown:
      stabilizationWindowSeconds: 300 # 5 分钟窗口内保留最高建议值，防止缩容抖动
      policies:
        - type: Percent
          value: 25
          periodSeconds: 60 # 每分钟最多缩减当前副本的 25%
```

从指标超过阈值到新 Pod 调度、拉镜像、通过 `startupProbe` 与 `readinessProbe` 接管流量通常需要几十秒。因此抢票开售前的瞬时冲峰不能只靠 HPA 临场反应，仍需提前预设足够的 `minReplicas`（或定时预扩容）。

## 在 kind 中安装 metrics-server 的避坑指引

HPA 依赖集群中运行的 **metrics-server** 提供资源指标。在本地 `kind` 集群中，各节点的 `kubelet` 默认使用自签名 TLS 证书，直接安装官方默认 `components.yaml` 会因证书校验失败导致 `metrics-server` 无法就绪、`kubectl top pods` 报错。

安装后必须为 `metrics-server` 的启动参数追加 `--kubelet-insecure-tls`（仅限本地测试环境），并验证指标可读：

```sh kind 环境部署并验证 metrics-server
kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml

# kind 节点 kubelet 使用自签名证书，本地实验需追加 --kubelet-insecure-tls
kubectl -n kube-system patch deployment metrics-server --type='json' \
  -p='[{"op": "add", "path": "/spec/template/spec/containers/0/args/-", "value": "--kubelet-insecure-tls"}]'

kubectl -n kube-system rollout status deployment/metrics-server
kubectl top nodes
kubectl top pods
```

执行完后再部署 `k8s/hpa.yaml`，用 `kubectl describe hpa goticket-api-hpa` 观察 `Targets` 一栏是否从 `<unknown>/70%` 变为具体百分比。

## 把扩缩容与固定副本数分开管理

若 Deployment 同时启用了 HPA，后续做持续发布或模板渲染时（见后续 Helm 与 GitOps 章节），**切忌在每次同步时把固定的 `spec.replicas` 强行覆盖回去**，否则会与 HPA 控制器互相拉扯副本数。

同时还要注意业务瓶颈匹配：如果观测到 API Pod 的 CPU 利用率很低，但消息队列积压或数据库等待持续攀升，盲目增加 API 副本不仅无法缓解瓶颈，反而会按副本数成倍放大数据库连接池压力。扩容前必须先核算单副本数据库最大连接数 × `maxReplicas` 是否仍在 PostgreSQL 承受上限之内。

## 容易忽略的细节

- HPA 按 `Utilization` 计算时，**所有参与统计的容器都必须配置 `resources.requests.cpu`**；只要缺少该字段，HPA 事件就会报 `missing request for cpu` 且 `Targets` 显示为 `<unknown>`。
- 若需按队列积压长度或 HTTP QPS 扩缩容，可接入 Prometheus Adapter 等自定义指标适配器，将 `type: Pods` 或 `type: External` 指标接入 `autoscaling/v2`。

## 官方参考

- [Kubernetes · Pod 水平自动扩缩（HPA）](https://kubernetes.io/zh-cn/docs/tasks/run-application/horizontal-pod-autoscale/)
- [Kubernetes · HPA 扩缩容行为配置](https://kubernetes.io/zh-cn/docs/tasks/run-application/horizontal-pod-autoscale/#configurable-scaling-behavior)
- [Kubernetes · metrics-server 仓库与说明](https://github.com/kubernetes-sigs/metrics-server)
