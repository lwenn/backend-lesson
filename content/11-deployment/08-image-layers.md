---
id: image-layers
title: 镜像层、构建缓存与可重复性
summary: 只改动一个处理器文件，为何重新下载所有模块？
---

## 构建输入决定缓存

每个指令依赖上一步文件系统状态与本次输入。先复制依赖清单再下载，再复制源码，可以让业务改动避开依赖层。BuildKit 缓存挂载还可以复用编译中间结果。

## 动手验证

```dockerfile
# 放在已设置 WORKDIR 的 Go 构建阶段
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN --mount=type=cache,target=/root/.cache/go-build CGO_ENABLED=0 go build -trimpath -o /out/api ./cmd/api
```

## 独立练习

用本地 docker build --progress=plain 连续构建两次，再只改 README。哪些层会重新执行？

## 参考解答

清单层通常命中，COPY . . 可能失效。用 .dockerignore 排除无关文件和本地配置，固定基础镜像摘要。包含密钥的文件即使后续删除，也可能留在早期镜像层。

## 官方参考

- [docs.docker.com](https://docs.docker.com/build/cache/optimize/)
