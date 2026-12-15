---
id: modules
title: 模块路径、版本与可重复构建
summary: 同事拉下代码却编译了另一个版本的依赖，如何从构建结果反查原因？
---

## 从包到构建列表

Go 按模块路径识别一组包。主模块及依赖声明的最低版本共同约束构建，最小版本选择对同一路径取这些下界的最大值。go.sum 保存校验值，实际选版要看构建列表。

本机的 go.work 或 replace 可以改变源码来源。提交前先关掉工作区再构建一次，否则本地兄弟目录可能掩盖缺失的依赖。

## 动手验证

在上一节的 goticket 目录执行。只用标准库时，依赖图很短。接入 Gin 后重跑，比较直接依赖和间接依赖。

```sh
go env GOMOD GOWORK
go mod graph
GOWORK=off go list -m all
GOWORK=off go build -o ticket-api ./cmd/api
go version -m ticket-api
```

## 独立练习

A 要求库 v1.3，B 要求 v1.6，仓库最新 v1.9。三者没有其他约束，构建会自动选最新吗？怎样确认二进制使用了哪个版本？

## 参考解答

同一模块路径选 v1.6。用 go list 查看计划，再用 go version -m 检查成品中的实际依赖。未链接进程序的包不会仅因出现在构建列表而出现在二进制中。

## 官方参考

- [go.dev](https://go.dev/ref/mod)
