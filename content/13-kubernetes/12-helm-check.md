---
id: helm-check
title: 模板渲染与配置漂移
summary: Chart 在测试环境能安装，换到生产配置后却多了错误的端口。
---

## 检查最终清单

模板值经历默认配置、多份覆盖文件和命令行覆盖。类型也会影响渲染。用 values.schema.json 约束类型及范围，用离线渲染审查实际资源对象。

将 Helm 视为生成 Kubernetes 对象的一道构建步骤。默认端口是 8080，若覆盖文件只修改容器声明，却没有修改应用真正监听的地址，就会出现 Pod 已启动但 Service 无法连接的情况。审查时把应用监听、探针端口、Service 的 targetPort 三处一起追踪。

## 动手验证

```sh
# 假设当前目录含已编写的 Chart 与两份练习配置
helm lint ./deploy/charts/goticket -f values-test.yaml
helm template ticket ./deploy/charts/goticket -f values-test.yaml > test.yaml
helm template ticket ./deploy/charts/goticket -f values-prod.yaml > prod.yaml
diff -u test.yaml prod.yaml
```

本例只做本地渲染。使用相同 release 名，差异就集中在环境配置上。diff 的退出码 1 表示存在差异，审查这些差异是否完全属于预期，避免把合法的副本差异误判为工具执行失败。

做一轮有意的错误配置实验。把本地对照文件的 port 设为 8081，确认渲染后的容器端口也发生变化。若二进制仍固定监听 8080，清单虽然可以通过语法检查，按端口名发起的探针却无法连通实际进程。恢复配置后重新渲染并核对。

## 独立练习

lint 成功能否保证集群支持所用 API、镜像能拉取、探针能返回成功？哪些差异应阻止发布？

## 参考解答

离线工具无法验证所有运行前提。核对 selector、Service 端口、资源上限、镜像摘要和权限。在受控测试集群补做服务端试运行与实际就绪验证，渲染文件避免包含真实密钥。

## 官方参考

- [helm.sh](https://helm.sh/docs/chart_template_guide/)
