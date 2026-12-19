---
id: helm
title: Helm Chart 与环境配置
summary: 把前面验证过的资源打包成 Chart，使用 Go 模板与不同的 values 在本机与测试集群复用。
---

## 建立最小 Chart 与 Go 模板语法

在 `deploy/charts/goticket/templates` 下组织模板，把 `Chart.yaml` 与参数文件放在 `deploy/charts/goticket` 目录。Chart 本身不负责编译 Go 二进制，而是把一组可参数化的 Kubernetes YAML 打包复用：`Chart.yaml` 的 `version` 记录包版本，`values` 控制副本数和镜像标签。

```yaml deploy/charts/goticket/Chart.yaml
apiVersion: v2
name: goticket
description: GoTicket API
version: 0.1.0
type: application
```

Helm 模板底层使用 Go `text/template` 引擎，配合 Sprig 函数库完成渲染。日常编写 Chart 只需先掌握四类核心语法：
- **`.Release.Name` 与 `.Values.*`**：分别读取当前安装实例名（如 `demo`）与参数文件中的配置项（如 `.Values.replicas`）。
- **管道与格式化（`printf ... | quote`）**：通过 `|` 把前一步的输出传给下一个函数，`printf "%s:%s" ...` 拼接镜像仓库与标签，再用 `quote` 加上双引号，防止纯数字标签（如 `"20261217"`）被 YAML 解析成整型。
- **命名模板与 `include`**：在 `templates/_helpers.tpl` 中用 `{{- define "goticket.labels" -}}` 抽取公共标签片段，随后在资源清单中通过 `{{- include "goticket.labels" . | nindent 4 }}` 引入并自动缩进 4 个空格。相比 Go 原生 `template` 动作，`include` 会返回字符串，因此能够继续通过管道交给 `nindent` 排版。

## 分离默认值和环境覆盖

先编写完整默认值 `values.yaml`，再在同目录创建仅覆盖差异字段的 `values-lab.yaml`（例如只覆盖 `replicas: 2` 和本地测试镜像标签）。把各环境需要变更的参数收口到 `values`，把已调优的 `resources` 和探针结构留在模板里，避免不同环境各自复制一份 YAML 后逐渐漂移。

```yaml deploy/charts/goticket/values.yaml
replicas: 1
image:
  repository: goticket-api
  tag: lab-v1
  pullPolicy: IfNotPresent
port: 8080
resources:
  requests:
    cpu: "250m"
    memory: "128Mi"
  limits:
    cpu: "1000m"
    memory: "512Mi"
```

同步准备本地实验覆盖文件 `deploy/charts/goticket/values-lab.yaml`，内容只需写出需要改变的项：

```yaml deploy/charts/goticket/values-lab.yaml
replicas: 2
image:
  tag: lab-v1
```

## 把部署和服务放进同一个模板

按 `Release.Name` 动态生成资源名与选择器，这样在同一命名空间或不同环境下部署多个 release 也不会命名冲突；在模板中保留资源配额和经过调优的三大探针结构，同时创建 `templates/_helpers.tpl` 复用标签。

```yaml deploy/charts/goticket/templates/_helpers.tpl
{{- define "goticket.selectorLabels" -}}
app.kubernetes.io/name: goticket-api
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}
```

将服务与工作负载放进 `templates/api.yaml`（若后续接入 HPA 接管副本数，可通过 `{{- if not .Values.autoscaling.enabled }}` 按条件省略 `replicas`）：

```yaml deploy/charts/goticket/templates/api.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ .Release.Name }}-api
  labels:
    {{- include "goticket.selectorLabels" . | nindent 4 }}
spec:
  replicas: {{ .Values.replicas }}
  selector:
    matchLabels:
      {{- include "goticket.selectorLabels" . | nindent 6 }}
  template:
    metadata:
      labels:
        {{- include "goticket.selectorLabels" . | nindent 8 }}
    spec:
      containers:
        - name: api
          image: {{ printf "%s:%s" .Values.image.repository .Values.image.tag | quote }}
          imagePullPolicy: {{ .Values.image.pullPolicy }}
          ports:
            - name: http
              containerPort: {{ .Values.port }}
          resources:
            {{- toYaml .Values.resources | nindent 12 }}
          startupProbe:
            httpGet: { path: /healthz, port: http }
            periodSeconds: 2
            timeoutSeconds: 2
            failureThreshold: 30
          readinessProbe:
            httpGet: { path: /readyz, port: http }
            periodSeconds: 5
            timeoutSeconds: 2
          livenessProbe:
            httpGet: { path: /healthz, port: http }
            periodSeconds: 10
            timeoutSeconds: 3
---
apiVersion: v1
kind: Service
metadata:
  name: {{ .Release.Name }}-svc
spec:
  selector:
    {{- include "goticket.selectorLabels" . | nindent 4 }}
  ports:
    - port: 80
      targetPort: http
```

模板能成功求值，只证明 YAML 语法可渲染。如果 Deployment 选择器与 Service 选择器引用的 `include` 名称或缩进不一致，Pod 仍可能正常启动但 Service 后端 `EndpointSlice` 为空。

## 先渲染，后安装

所有命令从仓库根目录执行。先做语法校验与离线渲染检查，确认副本数、资源配额和镜像标签符合预期，再安装到独立命名空间 `helm-lab`：

```sh Helm · 本地集群渲染与安装
chart=deploy/charts/goticket
helm lint "$chart" -f "$chart/values-lab.yaml"
helm template demo "$chart" -f "$chart/values-lab.yaml" > /tmp/goticket.yaml
helm upgrade --install demo "$chart" -n helm-lab --create-namespace \
  -f "$chart/values-lab.yaml" --wait
helm history demo -n helm-lab
```

同一 release 名再次执行 `helm upgrade` 会生成新的修订号，出错时可用 `helm rollback demo 1 -n helm-lab` 回退。若 `--wait` 超时，优先查看 `kubectl -n helm-lab get events` 区分镜像拉取失败、资源不足和探针失败，不要盲目重复安装。

## 容易忽略的细节

- `helm template` 成功无法验证镜像能否在节点拉取、数据库是否可达；安装后仍需配合 `kubectl describe pod` 与应用日志核实运行态。
- 如果 `values` 中误把镜像标签拼错，离线渲染出来的 YAML 依然完全合法，直到调度到节点后才会报 `ImagePullBackOff`；此时容器尚未启动，应用日志为空，必须从 Pod 事件排查镜像名。

## 官方参考

- [Helm · 模板入门指南](https://helm.sh/docs/chart_template_guide/getting_started/)
- [Helm · 命名模板与 include](https://helm.sh/docs/chart_template_guide/named_templates/)
- [Helm · helm template 命令说明](https://helm.sh/docs/helm/helm_template/)
