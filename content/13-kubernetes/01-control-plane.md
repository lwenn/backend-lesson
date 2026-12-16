---
id: '8.1'
title: Kubernetes 控制面与工作负载
summary: 掌握 Control Plane 与 Worker Node 架构，用最小 Deployment 与 Service 清单观察副本和端点。
---

## Control Plane 与 Worker Node 协作机制

Kubernetes 是声明式容器编排系统：你只需在 YAML 中声明“期望保持 3 个副本”，控制平面会持续将实际状态向期望状态收敛。**Control Plane** 包含 `API Server`（唯一入口）、`etcd`（分布式键值存储，保存集群状态）、`Scheduler`（调度 Pod 到合适节点）、`Controller Manager`（维持副本数与自愈）。**Worker Node** 上运行 `kubelet`（执行创建/监控 Pod）与 `kube-proxy`（维护 Service 流量转发规则）。

跟踪一次 apply。API Server 接收资源声明，Deployment 控制器据此管理 ReplicaSet，ReplicaSet 控制器根据缺少的副本数创建 Pod 对象。此时有了对象，容器还没有开始运行。调度器给每个未分配的 Pod 选择节点，节点上的 kubelet 才让容器运行时准备镜像并启动进程。

Deployment 描述希望运行什么，Service 给不断变化的 Pod 提供同一个访问入口。两者靠标签关联。删除一个副本后，新的 Pod 即使拿到不同的 IP，只要标签匹配并通过就绪判断，仍可被纳入服务端点。下面的最小清单还没有业务就绪探针，后续会补上。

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

未指定命名空间时，清单应用到当前上下文选定的命名空间。新建 kind 环境通常是 default。port-forward 会占用终端，在另一个终端执行 `curl -i http://127.0.0.1:18080/healthz`。这能检查转发选中的一个 Pod，但不能证明所有副本都健康，也没有经过完整的集群 Service 转发路径。

## 容易忽略的细节

- 示例采用本地实验标签。交付时固定不可变镜像摘要，核对 kubectl 上下文和命名空间。kube-proxy 的能力也可能由网络插件提供。
- 两个节点可能在不同时间拉取同一标签。若标签已被重新指向另一个构建，两台机器上显示的名称相同，实际运行内容却可能不同。发布后对照 Pod 状态中的 imageID，确认每个副本运行的是预期构建。

## 官方参考

- [Kubernetes · Deployment](https://kubernetes.io/zh-cn/docs/concepts/workloads/controllers/deployment/)
- [Pod 生命周期](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/)
