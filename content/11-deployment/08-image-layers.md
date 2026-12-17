---
id: image-layers
title: 镜像层、构建缓存与可重复性
summary: 只改动一个处理器文件，为何重新下载所有模块？
---

## 构建输入决定缓存

Dockerfile 的每一条指令都会基于上一层的状态和本次输入生成缓存键。一旦某一层输入变化导致缓存失效（Cache Miss），**它后面的所有指令都会顺次重新执行**。因此必须把“变化频率低”的步骤放在前面，“变化频率高”的业务代码放在后面：

```text 层缓存顺序对比（右侧改一行代码即全量失效）
推荐顺序（缓存命中高）                错误顺序（修改代码触发重下依赖）
  COPY go.mod go.sum ./  [CACHED]      COPY . .              [失效!]
          │                                    │
          ▼                                    ▼
  RUN go mod download    [CACHED]      RUN go mod download   [被迫重跑!]
          │                                    │
          ▼                                    ▼
  COPY . .               [仅此处失效]   RUN go build ...      [被迫重跑!]
```

将稳定的 `go.mod` 与 `go.sum` 单独复制并下载依赖后，只有依赖清单本身变动时才需要重新拉取模块；改业务代码只会导致最后的 `COPY . .` 与编译层重跑。

## 动手验证：BuildKit 缓存挂载与可重复构建

结合 BuildKit 的 `--mount=type=cache` 挂载编译缓存，可以跨次构建复用 Go 编译器生成的中间对象文件（`.a`），同时避免把庞大的缓存目录打包进最终镜像层：

```dockerfile 启用 BuildKit 缓存与可重复编译参数
# 建议在 FROM 中固定基础镜像摘要，确保团队与 CI 拉取到完全相同的字节
FROM golang:1.23-alpine@sha256:6c5c9590f169f77c8046e45c611d3b28fe477789acd8d3762d23d4744de69812 AS builder
WORKDIR /src

COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod \
    go mod download

COPY . .
RUN --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/server ./cmd/api
```

记得在项目根目录创建 `.dockerignore`，阻止 `.git`、测试产物与本地敏感文件进入构建上下文：

```text .dockerignore 示例
.git
.env*
tmp/
dist/
*.out
```

在项目根目录连续使用 `docker build --progress=plain -t goticket-api:cache .` 构建两次，然后只改动一个 `.go` 处理器文件再次构建，观察输出中 `go mod download` 是否标注为 `CACHED`。`-trimpath` 用于去除二进制中的本机绝对路径信息，再配合固定基础镜像 `@sha256:...` 摘要与锁定的 `go.sum`，即可让不同机器构建出可复现的镜像产物。

## 独立练习

用本地 `docker build --progress=plain` 连续构建两次，随后只修改 `README.md` 再构建一次。哪些指令会命中缓存，哪些会重新执行？为什么在早期层 `COPY . .` 后再用 `RUN rm .env` 仍然不安全？

## 参考解答

如果 `.dockerignore` 没有排除 `README.md`，那么 `go mod download` 之前的层仍会命中 `CACHED`，但 `COPY . .` 及之后的 `go build` 都会失效并重新执行。即使在后续层执行 `rm .env`，该文件依然永久保存在前一层的文件系统快照里（可通过查看镜像层导出包提取），正确做法是通过 `.dockerignore` 从源头排除秘密，且不在镜像里存放密钥。

## 官方参考

- [Docker · 优化构建缓存](https://docs.docker.com/build/cache/optimize/)
- [Docker · 构建最佳实践与 .dockerignore](https://docs.docker.com/build/building/best-practices/)
