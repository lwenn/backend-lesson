---
id: delivery
title: 从一次提交到发布与回退
summary: 完成 Kubernetes 与 GitOps 交付闭环演练，把代码、镜像、配置与运行证据串成可回退流程，为第 14 模块综合设计打下基线。
isMilestone: true
milestoneBadge: 实战 M8
---

## 准备两次可区分的构建

要实现“从任意响应追查到源码提交”，先在 Go 服务中预留编译期版本变量，并通过 `-ldflags` 在构建时把 Git 短提交号或语义标签注入 `/version` 接口：

```go version.go · 编译期注入版本
package main

import (
	"fmt"
	"net/http"
)

var version = "dev" // 构建时通过 -ldflags "-X main.version=..." 覆盖

func versionHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-App-Version", version)
	fmt.Fprintf(w, "{\"version\":%q}\n", version)
}
```

本地测试或 CI 流水线分别构建 `lab-v1` 与 `lab-v2` 两个可区分构建，导入 `kind` 集群或推入镜像仓库：

```sh 构建带 Git 提交号的可区分镜像
go build -ldflags "-X main.version=lab-v1-$(git rev-parse --short HEAD)" -o bin/api .
docker build --build-arg VERSION=lab-v1 -t goticket-api:lab-v1 .
kind load docker-image goticket-api:lab-v1 --name goticket
```

构建后记录下镜像摘要（Digest）与 Git Commit，仅修改环境 `values` 文件中的 `image.tag`。不要让两个版本共用 `latest` 标签，否则即使看到 Pod 重建也难以确认实际运行的是哪一版代码。

## 完成一次可追溯的发布

合并配置仓库提交后，逐项核对以下四处信息是否形成闭环：
1. Git 配置仓库的 `targetRevision` 与 `image.tag`；
2. Argo CD 报告的 `Synced` 与 `Healthy` 状态；
3. 集群内 Pod 实际加载的 `imageID`；
4. 下单与 `/version` 接口返回的实际版本号及请求延迟、错误率。

若发现应用健康检查已通过但业务下单失败，先排查数据库迁移、消息事件格式与权限配置，**只有确认旧版二进制能够安全读写当前库表结构时，才允许执行版本回退**。

## 用证据完成复盘

编写一页发布与运行手册（`README`），写明如何在本地从零拉起集群、每个组件（API / DB / Redis / RabbitMQ / Worker / Argo CD）的职责边界、如何复现并发抢票与慢请求排查，以及本次演练中哪个 Git 提交触发故障、哪个提交恢复了服务。

复盘时间线需完整覆盖**首次发现、做出决定、回退生效、积压消退**四个关键时刻：如果回退镜像后发件箱或队列里仍有 `PENDING` 订单，整体恢复时间（MTTR）应计算到所有积压订单也处理完毕为止。

## 容易忽略的细节

- 镜像回退不会自动撤销已经执行的数据库迁移。新增字段与状态值时，必须按“扩展兼容双读写 → 切换写入 → 清理旧字段”的顺序演练。
- 演练时用旧镜像读取一条新版本写入的订单记录，确认旧代码遇到未知枚举或新增列时不会 panic，这是保障上线后可安全回退的前提。

## 实验：完成 K8s/GitOps 交付与回退闭环

1. 在独立配置提交中把镜像改为一个不存在的实验标签（如 `lab-broken`），收集 Argo CD 状态、Pod `Events` 与就绪副本数变化。
2. 在 Git 配置仓库还原该提交并完成同步（手动或自动），恢复服务到稳定版本。
3. 请求 `/version` 与下单接口确认业务恢复，整理“代码 → 镜像 → 配置 → 运行指标 → 回退恢复耗时”的完整交付档案，为下一模块（第 14 模块：综合系统设计与实战）的全链路架构答辩与故障演练做好环境基线。

## 验收清单

- [ ] CI 测试报告、镜像标签和 Git 修订可相互对应。 <!-- id:cdelivery_1 -->
- [ ] 两套 values 渲染差异符合预期，发布后探针和业务接口均成功。 <!-- id:cdelivery_2 -->
- [ ] 保留一次失败与恢复的时间线，解释 Synced 与 Healthy 的区别。 <!-- id:cdelivery_3 -->
- [ ] README 写明运行方法、架构、对账、告警和恢复步骤。 <!-- id:cdelivery_4 -->

## 官方参考

- [Argo CD · Application 声明规范](https://argo-cd.readthedocs.io/en/stable/user-guide/application-specification/)
- [Argo CD · 自动同步策略](https://argo-cd.readthedocs.io/en/stable/user-guide/auto_sync/)
- [Go · 链接器 ldflags 参数注入](https://pkg.go.dev/cmd/link)
