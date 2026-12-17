---
id: helm-check
title: 模板渲染与配置漂移
summary: Chart 在默认配置能安装，覆盖环境参数后为什么端口或资源配额出错？
---

## 检查最终渲染清单

Helm 渲染出的最终配置往往叠加了 `values.yaml` 默认值、环境覆盖文件（如 `values-lab.yaml`）以及命令行 `--set` 参数。类型转换或局部覆盖很容易悄悄改变预期：例如在覆盖文件中只改了容器 `port: 8081`，却没有让 Go 二进制实际监听 `8081`，结果渲染出来的 Pod 已就绪端口声明与 Service `targetPort: http` 仍指向 `8081`，而进程依然监听在 `8080`，造成连接被拒。

工程上应当把 Helm 渲染视为交付流水线的一道**构建与静态审查步骤**：用 `values.schema.json` 校验必填字段与类型范围，再通过离线 `helm template` 对比不同配置渲染出的真实 Kubernetes 清单差异。

## 动手验证：对比默认 values 与 values-lab 渲染差异

沿用上一课在 `deploy/charts/goticket` 创建的 `values.yaml`（默认 1 副本）和 `values-lab.yaml`（覆盖为 2 副本），使用相同的 release 名称 `demo` 离线渲染两份清单并执行 `diff -u`：

```sh 对比默认配置与 lab 环境渲染产物
chart=./deploy/charts/goticket

helm lint "$chart"
helm lint "$chart" -f "$chart/values-lab.yaml"

helm template demo "$chart" > /tmp/goticket-default.yaml
helm template demo "$chart" -f "$chart/values-lab.yaml" > /tmp/goticket-lab.yaml

# 注意：存在差异时 diff 返回退出码 1，这是预期行为
diff -u /tmp/goticket-default.yaml /tmp/goticket-lab.yaml || true
```

使用相同 release 名时，`diff -u` 会把全部噪音过滤掉，只高亮环境覆盖引起的真实变化（例如 `replicas: 1` 变为 `replicas: 2`）。如果 diff 输出中意外出现 Service 名称变化、端口映射错位或 `selector` 被改写，必须在提交到集群前立刻拦截。

接着做一轮有意破坏配置的对照实验：临时用命令行覆盖 `--set port=8081` 重新渲染，观察 Deployment 的 `containerPort` 与探针引用的命名端口 `http` 如何同步改变；随后恢复参数重新渲染并确认与预期一致。

## 独立练习

`helm lint` 和 `helm template` 全部成功，能否保证清单在目标集群上一定安装成功？审查 `diff -u` 时，哪些字段发生非预期改动必须阻止发布？

## 参考解答

离线检查无法验证集群支持哪些 API 版本、节点是否存有镜像、密钥是否存在或探针能否真正通过。审查差异时，一旦发现 `selector.matchLabels`、Service `port/targetPort`、资源上限或关键环境变量出现非预期变更，就必须阻止发布；在入库前还应补充集群服务端预演（`kubectl apply --dry-run=server`）并确保渲染输出绝不泄露真实密钥。

## 官方参考

- [Helm · Chart 模板开发指南](https://helm.sh/docs/chart_template_guide/)
- [Helm · 使用 Schema 约束 values 类型](https://helm.sh/docs/topics/charts/#schema-files)
