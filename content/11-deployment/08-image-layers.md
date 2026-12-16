---
id: image-layers
title: 镜像层、构建缓存与可重复性
summary: 只改动一个处理器文件，为何重新下载所有模块？
---

## 构建输入决定缓存

每个指令依赖上一步文件系统状态与本次输入。先复制依赖清单再下载，再复制源码，可以让业务改动避开依赖层。BuildKit 缓存挂载还可以复用编译中间结果。

假设先复制整个工程，然后执行 go mod download。即使只改一行日志，COPY 的输入也会变化，后面的依赖下载步骤往往无法沿用此前的层。将稳定的依赖文件单独复制后，只有依赖清单或之前的构建输入发生变化时才需要重新处理这一层。

## 动手验证

```dockerfile
# 放在已设置 WORKDIR 的 Go 构建阶段
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN --mount=type=cache,target=/root/.cache/go-build CGO_ENABLED=0 go build -trimpath -o /out/api ./cmd/api
```

接续上一节 builder 阶段，连续使用 `docker build --progress=plain .` 构建两次，再只修改一个业务文件并重建。检查下载依赖的步骤是否显示 CACHED。缓存挂载可以跨次构建保留编译结果，但不会把挂载目录打包进产物。要复现同一版本还要固定基础镜像摘要和依赖清单。

## 独立练习

用本地 docker build --progress=plain 连续构建两次，再只改 README。哪些层会重新执行？

## 参考解答

清单层通常命中，COPY . . 可能失效。用 .dockerignore 排除无关文件和本地配置，固定基础镜像摘要。包含密钥的文件即使后续删除，也可能留在早期镜像层。

## 官方参考

- [docs.docker.com](https://docs.docker.com/build/cache/optimize/)
