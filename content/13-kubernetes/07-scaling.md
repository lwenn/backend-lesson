---
id: '8.4'
title: 弹性伸缩与发布管理
summary: 配置 HPA 水平自动扩缩容，理解 Helm Chart 应用打包与 GitOps 自动化发布流水线。
---

## HPA 自动扩缩容实战

配置 **HPA（HorizontalPodAutoscaler）** 后，K8s 会根据 Pod 的 CPU/内存利用率或自定义 QPS 指标自动增减副本数，轻松扛住突发流量并在低谷期自动缩容节省云成本。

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

持续交付分为自动测试、构建镜像、提交声明式配置和集群同步。用下面的 HPA 时先安装指标服务并配置 CPU requests。避免在每次同步时覆盖 HPA 管理的 replicas。

## 容易忽略的细节

- 配置 HPA 前必须先在 Deployment 中设置 `resources.requests.cpu`，否则 HPA 无法计算 CPU 利用率百分比。

## 官方参考

- [Kubernetes · HPA](https://kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/)
