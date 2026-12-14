# Go 服务端开发指南 · GoTicket

[在线手册](https://lwenn.github.io/backend-lesson/) 围绕票务项目讲解 Go 服务端开发，共 12 个模块、62 节课和 15 个实战。页面用 React 19、TypeScript 和 Vite 实现，无需数据库或后端服务。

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
| `src/data/modules/` | 按模块编号排列的课程 JSON |
| `src/data/course.ts` | 课程类型、索引和链接 |
| `src/state/` | 学习进度、界面偏好、记录持久化与恢复 |
| `src/lib/` | 哈希路由、检索与关键词别名 |
| `src/styles/`、`src/assets/` | 主题、响应式样式与插图 |
| `tests/`、`e2e/` | 单元测试和浏览器测试 |

修改课程时请保留已有文件的编号、章节 ID 和验收项 ID，确保旧链接和记录继续有效。新增模块按顺序追加 JSON，构建时会自动读取。每个模块的 `quiz` 依次包含题目、选项、从零开始的正确答案序号和解析。正文支持行内代码、加粗和换行，代码示例使用 `sections[].code` 存储。增加课程时同步更新测试中的数量断言。

## 发布到 GitHub Pages

本仓库使用 **Settings → Pages → Deploy from a branch → main → / (root)**。根目录的 `index.html` 是构建产物，直接修改它会在下一次构建时被覆盖。请编辑 `src/` 并在提交前执行以下命令。

```sh
npm test
npm run pages
```

将源码和更新后的根目录 `index.html` 一起提交并合入 `main`。GitHub Pages 会自动更新，无需额外的工作流、访问令牌或服务器重写规则。发布后可直接打开 [第一节](https://lwenn.github.io/backend-lesson/#read/0.1) 并刷新，检查深链接。部署到其他静态托管服务时也可直接上传 `dist/`。

所有运行资源都内联在 HTML 中。生产环境的「下载离线手册」提供同一份文件，本地开发时请先构建再打开 `dist/index.html`。

## 学习记录

进度、收藏、笔记、历史和偏好保存在当前浏览器的 `localStorage` 中，沿用 `goticket-handbook-3` 键与 `goticket-v3` 备份格式。在线版和离线文件的存储相互独立。更换设备或切换版本时，在「下载与备份」中导出 JSON，在目标浏览器中导入并确认替换。手册文件不包含个人记录。
