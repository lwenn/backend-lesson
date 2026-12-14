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

## 分离默认值和环境覆盖

先创建 values.yaml，再在同目录创建内容为 `replicas: 2` 的 values-lab.yaml。镜像使用前面加载到 kind 的版本，应用须实现两个探针路径。

```yaml values.yaml
replicas: 1
image:
  repository: goticket-api
  tag: lab-v1
port: 8080
```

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

## 容易忽略的细节

- 模板渲染成功无法验证镜像能否拉取、依赖能否连接。对照 kubectl describe、容器日志和探针检查运行状态。

## 官方参考

- [Helm · 模板入门](https://helm.sh/docs/chart_template_guide/getting_started/)
- [helm template](https://helm.sh/docs/helm/helm_template/)
