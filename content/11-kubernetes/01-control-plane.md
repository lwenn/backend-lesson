---
id: '8.1'
title: Kubernetes 控制面与工作负载
summary: 掌握 Control Plane 与 Worker Node 架构，编写生产级 Deployment 与 Service YAML 清单。
---

## Control Plane 与 Worker Node 协作机制

Kubernetes 是声明式容器编排系统：你只需在 YAML 中声明“期望保持 3 个副本”，控制平面会持续将实际状态向期望状态收敛。**Control Plane** 包含 `API Server`（唯一入口）、`etcd`（分布式键值存储，保存集群状态）、`Scheduler`（调度 Pod 到合适节点）、`Controller Manager`（维持副本数与自愈）。**Worker Node** 上运行 `kubelet`（执行创建/监控 Pod）与 `kube-proxy`（维护 Service 流量转发规则）。

```yaml k8s/deployment-service.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: goticket-api
spec:
  replicas: 3
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxUnavailable: 0 # 滚动发布期间保证可用副本不低于 3
      maxSurge: 1
  selector:
    matchLabels:
      app: goticket-api
  template:
    metadata:
      labels:
        app: goticket-api
    spec:
      containers:
        - name: server
          image: goticket-api:lab-v1
          ports:
            - containerPort: 8080
          resources:
            requests:
              cpu: "250m"
              memory: "128Mi"
            limits:
              cpu: "1000m"
              memory: "512Mi"
---
apiVersion: v1
kind: Service
metadata:
  name: goticket-api-svc
spec:
  selector:
    app: goticket-api
  ports:
    - port: 80
      targetPort: 8080
```

## 在本地集群里跑第一份清单

选择 kind 或已有的个人测试集群。下面使用新建的 kind 集群，项目根目录已有 Dockerfile。确保使用配置好的镜像与依赖。Service 用标签选择 Pod，若端口不可达，先核对 selector 与 EndpointSlice。

```sh 本地 kind 集群
kind create cluster --name goticket
kubectl config current-context
docker build -t goticket-api:lab-v1 .
kind load docker-image goticket-api:lab-v1 --name goticket
kubectl apply -f k8s/deployment-service.yaml
kubectl rollout status deployment/goticket-api
kubectl get pods,svc,endpointslices
kubectl port-forward svc/goticket-api-svc 18080:80
```

## 容易忽略的细节

- 示例采用本地实验标签。交付时固定不可变镜像摘要，核对 kubectl 上下文和命名空间。kube-proxy 的能力也可能由网络插件提供。

## 官方参考

- [Kubernetes · Deployment](https://kubernetes.io/zh-cn/docs/concepts/workloads/controllers/deployment/)
- [Pod 生命周期](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/)
