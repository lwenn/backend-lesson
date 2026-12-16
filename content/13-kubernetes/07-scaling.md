---
id: '8.4'
title: 弹性伸缩与发布管理
summary: 配置 HPA 水平自动扩缩容，理解 Helm Chart 应用打包与 GitOps 自动化发布流水线。
---

## HPA 自动扩缩容实战

配置 **HPA（HorizontalPodAutoscaler）** 后，K8s 会根据 Pod 的 CPU/内存利用率或自定义 QPS 指标自动增减副本数。从指标变化到新副本就绪存在延迟，开票前还要为短时间的流量高峰预留容量。

HPA 控制器周期性读取指标，按当前值和目标值的比值估计期望副本数。以 CPU 利用率为例，它比较实际用量和资源请求。某个容器请求 250m，实际用了 210m，利用率就是 84%。目标为 70% 时，若三个同配置副本都达到 84%，简单估算为 3 × 84 ÷ 70，向上取整得到 4。实际还受容忍区间、缺失样本、上下限和稳定窗口影响。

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
```

## 把扩缩容和发布分开管理

持续交付分为自动测试、构建镜像、提交声明式配置和集群同步。用上面的 HPA 时先安装指标服务并配置 CPU requests。避免在每次同步时覆盖 HPA 管理的 replicas。

先用 kubectl top pods 核实能读取 CPU 数据，再用 kubectl describe hpa 查看当前值、目标值及扩缩事件。CPU 低但队列持续增长时，瓶颈可能在数据库或消息处理。扩容前要核算新增实例的连接数，并检查能否用消息年龄等业务指标描述真实压力。

## 容易忽略的细节

只有指标服务能返回 Pod 的用量、相关容器也设置了 CPU 请求量，HPA 才能按利用率计算。若目标显示为 unknown，先用 `kubectl top pods` 核对指标能否读到，再检查实际生效的资源请求和 `kubectl describe hpa` 里的事件。

## 官方参考

- [Kubernetes · HPA](https://kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/)
