---
id: '6.2'
title: Go 多阶段镜像构建
summary: 用多阶段构建隔离编译工具，从实际构建结果比较体积、运行身份和依赖。
---

## Go 多阶段构建 Dockerfile

第一阶段需要 Go 编译器、依赖与源码，目标是得到一个可以在目标 Linux 环境运行的文件。第二阶段只复制这个文件和必需的运行材料。构建工具不会自动跟随 COPY 进入最终镜像。若程序依赖动态库或本地时区数据，先确定最终环境包含它们，再决定是否能使用静态运行镜像。

以项目根目录为构建上下文。下面使用支持纯 Go 编译的依赖，关闭 CGO。学习时选择满足 go.mod 要求的构建镜像，提交 CI 前固定到团队验证过的版本及摘要。检查 .dockerignore，避免把密钥和测试数据送入构建上下文。

```dockerfile Dockerfile
# --- 第一阶段：编译阶段 ---
FROM golang:alpine AS builder
WORKDIR /src

# 优先拷贝依赖文件，充分利用 Docker 层缓存
COPY go.mod go.sum ./
RUN go mod download

COPY . .
# 静态编译：关闭 CGO，去除调试符号表 (-s -w) 减小体积
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/server ./cmd/api

# --- 第二阶段：极简安全运行阶段 ---
FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /app
COPY --from=builder /out/server /app/server

# distroless:nonroot 默认以 UID 65532 运行，减少以 root 运行的风险
USER nonroot:nonroot
EXPOSE 8080
ENTRYPOINT ["/app/server"]
```

## 容易忽略的细节

从含有 cmd/api 和模块清单的 Go 工程根目录执行 `docker build -t goticket-api:lab .`。用 `docker run --rm -p 127.0.0.1:18080:8080 goticket-api:lab` 验证最小服务。容器中应监听 :8080，单独写 EXPOSE 不会发布端口。若已经接入依赖，还要提供相应网络和配置。

- 如果使用 `FROM scratch`（完全空镜像），必须手动从 builder 阶段拷贝 `/etc/ssl/certs/ca-certificates.crt`，否则 Go 服务发起任何 HTTPS 请求都会报 `x509: certificate signed by unknown authority`。

## 官方参考

- [Docker · 启动与依赖](https://docs.docker.com/compose/how-tos/startup-order/)
