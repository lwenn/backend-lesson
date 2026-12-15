---
id: delivery
title: 从一次提交到发布与回退
summary: 完成 GoTicket 的最后一次演练，把代码、镜像、配置和运行证据串起来。
isMilestone: true
---

## 准备两次可区分的构建

在 /version 或响应头中暴露构建标识。先部署 lab-v1，再构建 lab-v2 并加载到 kind 或推入可访问的镜像仓库。只修改环境配置中的 image.tag。CI 先验证测试和 Chart 渲染。

## 完成一次可追溯的发布

合并配置提交后核对 Argo CD 的目标修订与资源差异，等待同步和健康通过。调用订单接口确认业务路径正常，同时比较新旧版本延迟与错误率。

## 用证据完成复盘

写一页 README，说明如何本地运行、每个组件负责什么、如何复现最后一张票争用、如何查到一条慢请求，以及哪个 Git 提交恢复了服务。附上你的执行数据和未解决的问题。

## 容易忽略的细节

- 镜像回退不会撤销数据库迁移。新增列、兼容双读写、回填、切换和移除旧字段应分阶段演练。

## 实验：在个人测试环境模拟一次失败发布

1. 将镜像改成一个不存在的实验标签，观察同步状态、Pod 事件和就绪副本数。
2. 在配置仓库还原这次变更。检查 Diff，手动同步或等待自动同步。
3. 验证应用版本、健康检查与一次真实测试下单，记录恢复耗时。

## 验收清单

- [ ] CI 测试报告、镜像标签和 Git 修订可相互对应。 <!-- id:cdelivery_1 -->
- [ ] 两套 values 渲染差异符合预期，发布后探针和业务接口均成功。 <!-- id:cdelivery_2 -->
- [ ] 保留一次失败与恢复的时间线，解释 Synced 与 Healthy 的区别。 <!-- id:cdelivery_3 -->
- [ ] README 写明运行方法、架构、对账、告警和恢复步骤。 <!-- id:cdelivery_4 -->

## 官方参考

- [Argo CD · Application](https://argo-cd.readthedocs.io/en/stable/user-guide/application-specification/)
- [自动同步](https://argo-cd.readthedocs.io/en/stable/user-guide/auto_sync/)
- [Helm 集成](https://argo-cd.readthedocs.io/en/stable/user-guide/helm/)
