---
id: '8.1'
title: Kubernetes 控制面与工作负载
summary: 掌握 Control Plane 与 Worker Node 架构，理解最小调度单位 Pod，并用最小清单运行 Deployment 与 Service。
---

## Control Plane 与 Worker Node 协作机制

Kubernetes 是声明式容器编排系统：你只需在 YAML 中声明“期望保持 3 个副本”，控制平面会持续将实际状态向期望状态收敛。整个集群分为负责决策的 **Control Plane（控制面）** 和负责执行负载的 **Worker Node（工作节点）**：

```text Kubernetes 集群架构
+-------------------------------------------------------------------+
|                             Cluster                               |
|                                                                   |
|  +--------------------------- Control Plane -------------------+  |
|  |  kubectl / CI                                               |  |
|  |       |                                                     |  |
|  |       v                                                     |  |
|  |  [ API Server ] <---> [ etcd ]  (唯一状态存储)              |  |
|  |     ^       ^                                               |  |
|  |     |       |                                               |  |
|  |  [ Scheduler ]   [ Controller Manager ]                     |  |
|  |  (选择落地节点)   (维护 Deployment / ReplicaSet 副本数)     |  |
|  +-------|-----------------------------------------------------+  |
|          | Watch / 下发调度结果                                   |
|          v                                                        |
|  +------------------------ Worker Node ------------------------+  |
|  |  [ kubelet ] ---> 管理本机 Pod 生命周期与容器运行时         |  |
|  |  [ kube-proxy ] -> 维护 Service 到 Pod IP 的转发规则        |  |
|  |                                                             |  |
|  |  +--- Pod (最小调度单位，共享 IP 与 Volume) ---+            |  |
|  |  |  [ Container: goticket-api ]  (+ 可选 Sidecar)           |  |
|  |  +---------------------------------------------+            |  |
|  +-------------------------------------------------------------+  |
+-------------------------------------------------------------------+
```

跟踪一次 `kubectl apply`：API Server 校验并把期望状态写入 `etcd`；`Controller Manager` 中的 Deployment 控制器驱动 ReplicaSet 创建对应数量的 Pod 对象；`Scheduler` 为未绑定节点的 Pod 挑选合适节点；目标节点上的 `kubelet` 通知容器运行时拉取镜像并启动容器；同时 `kube-proxy` 根据就绪端点更新节点转发规则。

为什么 Kubernetes 的最小调度单位是 **Pod** 而不是单个容器？因为实际业务经常需要一个主容器搭配紧耦合的辅助容器（例如日志收集 Sidecar、初始化准备 InitContainer）。Pod 为同组容器提供**共享的网络命名空间（同一个 Pod IP、通过 `127.0.0.1` 互通）和共享存储卷**，并作为一个整体被原子地调度到同一台节点上同生共死。

## 第一份最小 Deployment 与 Service 清单

Deployment 描述期望运行什么以及保持多少副本，Service 则通过标签选择器（`selector`）为动态变化 IP 的 Pod 提供稳定的虚拟入口。下面先写一份去掉滚动策略细节与资源配额的最小清单，先跑通“声明副本 → 自动调度 → Service 转发”的主链路；资源限制与滚动更新预算将在后续两课逐步补齐。

```yaml k8s/deployment-service.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: goticket-api
spec:
  replicas: 3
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
          imagePullPolicy: IfNotPresent # 优先使用 kind 本地加载的镜像
          ports:
            - containerPort: 8080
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

`imagePullPolicy: IfNotPresent` 在本地实验非常关键：如果标签写成 `:latest` 或默认触发远端拉取，而本地镜像并未推送到公网仓库，节点就会报错 `ErrImagePull`。如果当前练习环境还没有启动 PostgreSQL / Redis 依赖，建议先用仅提供 `/healthz` 返回 `200 OK` 的最小健康检查镜像打包为 `goticket-api:lab-v1`，先验证编排与转发，再接入完整业务依赖。

## 在本地集群里跑第一份清单

使用 `kind` 在本机启动一个单节点测试集群，把本地构建好的镜像导入集群后执行 `apply`。若服务端口不可达，先核对 Service 的 `selector` 与 Pod 标签是否一致，再检查 `EndpointSlice` 中是否列出了 Pod IP。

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

未指定命名空间时，清单默认应用到当前上下文的 `default` 命名空间。`port-forward` 会占用当前终端，在另一个终端执行 `curl -i http://127.0.0.1:18080/healthz` 即可验证连通性。需要注意，`kubectl port-forward` 本质上会把流量转到转发器选中的某一个 Pod 上，适合本机调试，并不能直接证明所有副本都健康或集群内 Service 负载均衡路径完全正常。

## 容易忽略的细节

- 交付生产时不要长期使用可变标签（如 `lab-v1` 或 `latest`），而应固定不可变镜像摘要（`image@sha256:...`），同时核对 `kubectl config current-context` 防止误操作生产集群。
- 两个节点在不同时间拉取同一可变标签时，如果仓库里的镜像被覆盖推送，两台节点上显示相同的镜像名称，实际运行的代码却可能不同。排查版本不一致时，应比对 `kubectl get pod -o jsonpath='{.status.containerStatuses[0].imageID}'`。

## 官方参考

- [Kubernetes · 集群架构](https://kubernetes.io/zh-cn/docs/concepts/architecture/)
- [Kubernetes · Deployment](https://kubernetes.io/zh-cn/docs/concepts/workloads/controllers/deployment/)
- [Kubernetes · Pod 概念与生命周期](https://kubernetes.io/zh-cn/docs/concepts/workloads/pods/pod-lifecycle/)
