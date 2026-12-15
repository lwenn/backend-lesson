---
id: helm-check
title: 模板渲染与配置漂移
summary: Chart 在测试环境能安装，换到生产配置后却多了错误的端口。
---

## 检查最终清单

模板值经历默认配置、多份覆盖文件和命令行覆盖。类型也会影响渲染。用 values.schema.json 约束类型及范围，用离线渲染审查实际资源对象。

## 动手验证

```sh
# 假设当前目录含已编写的 Chart 与两份练习配置
helm lint ./chart -f values-test.yaml
helm template ticket ./chart -f values-test.yaml > test.yaml
helm template ticket ./chart -f values-prod.yaml > prod.yaml
diff -u test.yaml prod.yaml
```

## 独立练习

lint 成功能否保证集群支持所用 API、镜像能拉取、探针能返回成功？哪些差异应阻止发布？

## 参考解答

离线工具无法验证所有运行前提。核对 selector、Service 端口、资源上限、镜像摘要和权限。在受控测试集群补做服务端试运行与实际就绪验证，渲染文件避免包含真实密钥。

## 官方参考

- [helm.sh](https://helm.sh/docs/chart_template_guide/)
