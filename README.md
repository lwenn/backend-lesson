# Go 服务端开发指南 · GoTicket

[在线手册](https://lwenn.github.io/backend-lesson/) 围绕票务项目讲解 Go 服务端开发，面向有编程基础、第一次系统学习服务端的开发者。全书含 15 个模块、218 节课，其中 30 节有实战验收清单，另有 52 篇[组件指南](https://lwenn.github.io/backend-lesson/#library)。页面用 React 19、TypeScript 和 Vite 实现，无需数据库或后端服务。

## 建议学习顺序

| 模块 | 重点 | 交付物 |
| --- | --- | --- |
| 01–03 | Go、网络、Web 框架和分层 | 能处理请求、校验输入、区分错误的 API |
| 04–07 | PostgreSQL、数据库高并发演进、Redis、认证和授权 | 并发库存对账、数据库演进选型、请求重放和订单权限测试 |
| 08–11 | 消息投递、分布式系统、搜索分析和测试 | 重投与故障演练、查询计划和回归报告 |
| 12–15 | 部署、可观测性、Kubernetes、GitOps 和系统设计 | 可回退的发布记录与完整抢票验收报告 |

从[第一个接口](https://lwenn.github.io/backend-lesson/#read/0.1)开始。也可先用 [examples/booking](examples/booking/) 在本机走完下单、重试和异步出票。示例需要 Go 1.23+，只用标准库，采用内存存储和模拟身份。数据库、多实例和消息队列由后续课程逐步引入，完整系统需要读者按实验要求实现。

用 Ctrl+K 或 ⌘K 搜索课程、组件、代码和个人笔记。新课的独立练习附有可展开的参考解答。完成实验后在验收清单标记结果，建议保留实际命令和观测值。

## 本地开发

推荐使用 Node.js 24 LTS 和 npm。在仓库根目录执行以下命令，再打开终端显示的本地地址。

```sh
npm ci
npm run dev
```

| 命令 | 用途 |
| --- | --- |
| `npm run typecheck` | 检查应用、测试与配置的类型 |
| `npm test` | 运行 Vitest，检查课程数据、路由、搜索、进度与旧版备份 |
| `npm run build` | 检查类型并生成 `dist/index.html` |
| `npm run preview` | 在本机预览上一次生产构建 |
| `npm run test:e2e` | 构建并在 Chromium 中测试子路径、移动端交互、记录恢复及离线阅读 |
| `npm run pages` | 重新构建并将成品复制到仓库根目录的 `index.html` |
| `npm run format` | 用 Prettier 格式化源码和测试 |

首次运行浏览器测试前执行 `npx playwright install chromium`，已有 Chromium 的环境可通过 `CHROMIUM_PATH` 指定可执行文件。

## 如何修改

| 路径 | 内容 |
| --- | --- |
| `src/index.html`、`src/main.tsx`、`src/App.tsx` | 开发入口、应用挂载和导航 |
| `src/pages/` | 首页、模块目录、实战、学习记录与章节阅读 |
| `src/components/` | 导航、搜索与备份弹窗、代码块、自测和通用控件 |
| `content/` | Markdown 课程、模块介绍和自测 |
| `library/` | 组件的 Markdown 说明、接入示例、选型建议与关联章节 |
| `examples/booking/` | 独立的 Go 订单服务和并发测试 |
| `scripts/course.ts` | 解析 YAML 和 Markdown，校验元数据并提取验收项与参考链接 |
| `src/data/course.ts` | 课程类型、索引和链接 |
| `src/state/` | 学习进度、界面偏好、记录持久化与恢复 |
| `src/lib/` | 哈希路由、检索与关键词别名 |
| `src/styles/`、`src/assets/` | 主题、响应式样式与插图 |
| `tests/`、`e2e/` | 单元测试和浏览器测试 |

## 用 Markdown 写课

课程放在 [content/](content/) 中，按文件名排序。参考 [第一节](content/01-go/01-http.md) 和 [第一个实战](content/01-go/15-environment.md)。执行 `npm run dev` 后，保存 Markdown 会刷新页面。目录、全文检索和学习统计随课程内容更新。

在已有模块目录中新增一篇 `25-example.md`，文件名用两位数字指定顺序。为每篇课分配唯一且稳定的字符串 `id`，例如 `'0.1'`。重命名文件或调整顺序时保留 ID，旧链接、笔记和进度才能继续使用。

````markdown
---
id: health-check
title: 验证服务是否可用
summary: 用 curl 检查本地 Go 服务的响应。
---

## 发送请求

启动本地服务后，检查 `/healthz` 的状态码。

```sh 本机终端
curl -i http://127.0.0.1:8080/healthz
```

## 验收清单

- [ ] 确认状态码为 200。 <!-- id:health-check-status -->

## 官方参考

- [Go net/http](https://pkg.go.dev/net/http)
````

- 正文以 `##` 二级标题开头，每个二级标题对应一项目录。支持 GitHub 风格的表格、列表、链接和代码块。代码围栏的语言名后可写文件名或说明。
- `准备与目标` 和 `容易忽略的细节` 显示为提示框，以 `实验：` 开头的小节显示为实验步骤。
- 带有 `验收清单` 的课自动归为实战。每项独占一行，末尾注释保存全局唯一的验收 ID。移动或修改已有验收项时保留这个 ID。理论课省略整个清单。选修课在 YAML 中增加 `extra: true`。
- `官方参考` 使用 Markdown 链接列表，每项一个 HTTP 或 HTTPS 链接。
- 新模块在 `content/` 下按序追加目录，以 [模块说明](content/01-go/index.md) 为模板创建 `index.md`。正文是学习目标，YAML 中的 `quiz` 包含题目、三个选项、正确答案字母和解析。目录名去掉前缀编号后作为模块链接路径。调整顺序时保持路径稳定，旧版数字链接在 `src/lib/router.ts` 中映射。

构建时会检查必填字段、重复 ID、验收项格式和参考链接。Markdown 正文由 React Markdown 和 remark-gfm 渲染，原始 HTML 不会执行。

## 维护组件库

每个组件在 [library/](library/) 中有一篇 Markdown，例如 [GORM](library/gorm.md)。文件名决定详情链接，YAML 字段包括名称、分类、级别、摘要、仓库、文档和关联的课程 ID。使用 `related` 声明关联即可在课程和组件页面互相导航。独立程序与需要上下文的接入片段要明确区分，写清服务前提、预期结果和故障排查方法。

修改课程或组件总量后，请同步更新本说明以及 tests/、e2e/ 中的数量断言。

## 发布到 GitHub Pages

本仓库使用 **Settings → Pages → Deploy from a branch → main → / (root)**。根目录的 `index.html` 是构建产物，直接修改它会在下一次构建时被覆盖。请编辑 `content/`、`library/` 或 `src/` 并在提交前执行以下命令。

```sh
npm test
npm run pages
```

将源码和更新后的根目录 `index.html` 一起提交并合入 `main`。GitHub Pages 会自动更新，无需额外的工作流、访问令牌或服务器重写规则。发布后可直接打开 [第一节](https://lwenn.github.io/backend-lesson/#read/0.1) 并刷新，检查深链接。部署到其他静态托管服务时也可直接上传 `dist/`。

所有运行资源都内联在 HTML 中。生产环境的「下载离线手册」提供同一份文件，本地开发时请先构建再打开 `dist/index.html`。

## 学习记录

进度、收藏、笔记、历史和偏好保存在当前浏览器的 `localStorage` 中，沿用 `goticket-handbook-3` 键与 `goticket-v3` 备份格式。在线版和离线文件的存储相互独立。更换设备或切换版本时，在「下载与备份」中导出 JSON，在目标浏览器中导入并确认替换。手册文件不包含个人记录。
