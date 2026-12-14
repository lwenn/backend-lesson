---
id: '6.2'
title: Go 多阶段镜像构建
summary: 用多阶段构建隔离编译工具，从实际构建结果比较体积、运行身份和依赖。
---

## Go 多阶段构建 Dockerfile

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

- 如果使用 `FROM scratch`（完全空镜像），必须手动从 builder 阶段拷贝 `/etc/ssl/certs/ca-certificates.crt`，否则 Go 服务发起任何 HTTPS 请求都会报 `x509: certificate signed by unknown authority`。

## 官方参考

- [Docker · 启动与依赖](https://docs.docker.com/compose/how-tos/startup-order/)
