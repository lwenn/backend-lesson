---
id: helm
title: Helm Chart 与环境配置
summary: 把前面验证过的资源打包成 Chart，使用不同的 values 在本机与测试集群复用。
---

## 建立最小 Chart

创建 `deploy/charts/goticket/templates`，把下方两个文件放在 goticket 目录。Chart 的 version 管包版本，应用镜像由 values 选择。

```yaml Chart.yaml
apiVersion: v2
name: goticket
description: GoTicket API
version: 0.1.0
type: application
```

Chart 是一组带参数的 Kubernetes 清单。先准备好前面构建的 API 镜像并加载到本地集群，Chart 本身不负责编译 Go 程序。Helm 先读取元数据和默认值，再用传入的环境配置渲染模板。每次安装有一个 release 名，多个安装可复用同一份 Chart。Chart 包版本、应用镜像版本和某次安装的修订号需要分别记录。

## 分离默认值和环境覆盖

先创建 values.yaml，再在同目录创建内容为 `replicas: 2` 的 values-lab.yaml。镜像使用前面加载到 kind 的版本，应用须实现两个探针路径。

```yaml values.yaml
replicas: 1
image:
  repository: goticket-api
  tag: lab-v1
port: 8080
```

默认副本数为 1，练习文件只覆盖 replicas 时，镜像仓库、标签和端口仍继承默认配置。把每个环境确实需要变化的字段集中到 values 文件，通用的探针和资源结构留在模板里。

## 把部署和服务放进同一个模板

按 Release 名生成资源名和选择器。若启用 HPA，模板中应按条件省略 replicas。练习 Chart 只部署 API，Worker、配置与密钥引用由你添加。

```yaml templates/api.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ .Release.Name }}-api
spec:
  replicas: {{ .Values.replicas }}
  selector:
    matchLabels:
      app: {{ .Release.Name }}-api
  template:
    metadata:
      labels:
        app: {{ .Release.Name }}-api
    spec:
      containers:
        - name: api
          image: {{ printf "%s:%s" .Values.image.repository .Values.image.tag | quote }}
          ports:
            - name: http
              containerPort: {{ .Values.port }}
          readinessProbe:
            httpGet: { path: /readyz, port: http }
          livenessProbe:
            httpGet: { path: /healthz, port: http }
---
apiVersion: v1
kind: Service
metadata:
  name: {{ .Release.Name }}-svc
spec:
  selector:
    app: {{ .Release.Name }}-api
  ports:
    - port: 80
      targetPort: http
```

把 Release.Name 手工代入 demo，逐行核对 Deployment 的选择器、Pod 标签和 Service 的选择器是否指向同一组实例。模板表达式能成功求值，只能说明输入可渲染。如果三处命名约定不同，Pod 仍可能全部正常运行却没有流量。

## 先渲染，后安装

所有命令从仓库根目录执行。下面是手动 Helm 练习，使用单独命名空间。第二次升级后查看历史，在测试环境用 helm rollback 回到上一版本。

```sh Helm · 本地集群
chart=deploy/charts/goticket
helm lint "$chart"
helm template demo "$chart" -f "$chart/values-lab.yaml" > /tmp/goticket.yaml
helm upgrade --install demo "$chart" -n helm-lab --create-namespace \
  -f "$chart/values-lab.yaml" --wait
helm history demo -n helm-lab
```

先对比渲染出的副本数与镜像标签，再检查安装历史。相同 release 名执行 upgrade 会形成新的修订。若安装超时，先查看命名空间里的 Pod 事件，区分镜像错误、调度失败和探针失败，避免反复重试相同的模板。

## 容易忽略的细节

- 模板渲染成功无法验证镜像能否拉取、依赖能否连接。对照 kubectl describe、容器日志和探针检查运行状态。
- 例如 values 中的镜像标签拼错，渲染出的 YAML 仍然合法。调度成功后，节点拉取镜像才会失败。此时容器还没开始执行，应用日志可能为空，先从 Pod 事件中核对镜像名与拉取结果。

## 官方参考

- [Helm · 模板入门](https://helm.sh/docs/chart_template_guide/getting_started/)
- [helm template](https://helm.sh/docs/helm/helm_template/)
