---
id: '6.2'
title: Go 多阶段镜像构建
summary: 先掌握 Dockerfile 核心指令，再用多阶段构建隔离编译工具，产出极简且非 root 运行的生产镜像。
---

## Dockerfile 核心指令速览

写构建脚本前，先分清镜像构建时（`docker build`）与容器运行时（`docker run`）分别依赖哪些指令：

| 指令 | 作用阶段 | 核心用途与注意事项 |
| --- | --- | --- |
| `FROM` | 构建 | 指定基础镜像；务必固定主次版本（如 `golang:1.23-alpine`），避免 `latest` 漂移 |
| `WORKDIR` | 构建与运行 | 设定并自动创建后续指令的工作目录，尽量用绝对路径 |
| `COPY` | 构建 | 把宿主机文件复制到镜像层；比 `ADD` 更透明（不会自动解压远程包） |
| `RUN` | 构建 | 执行编译、安装依赖等命令，每条 `RUN` 生成一层镜像 |
| `ENV` / `EXPOSE` | 运行 | `ENV` 设置默认环境变量；`EXPOSE` **仅作端口文档声明，不自动映射宿主机端口** |
| `USER` | 运行 | 切换默认运行用户；使用纯数字 `UID:GID`（如 `65532:65532`）兼容 K8s `runAsNonRoot` 校验 |
| `ENTRYPOINT` | 运行 | 容器启动时的主进程命令；**必须用 JSON 数组格式**（`["/app/server"]`），确保接收 `SIGTERM` |

## Go 多阶段构建 Dockerfile

如果只用单个 `golang` 镜像运行服务，最终镜像会带着几百 MB 的编译器、源码和包缓存上线，既慢又增大攻击面。**多阶段构建（Multi-stage Build）** 在第一阶段（`builder`）完成静态编译，第二阶段只把编译好的单个二进制文件 `/out/server` 复制进极简运行镜像。

以 GoTicket 项目根目录为构建上下文，编写如下 `Dockerfile`（注意先配置 `.dockerignore` 排除 `.git`、本地 `.env` 与测试产物）：

```dockerfile Dockerfile
# --- 第一阶段：编译阶段 ---
FROM golang:1.23-alpine AS builder
WORKDIR /src

# 优先拷贝依赖清单，充分利用 Docker 层缓存
COPY go.mod go.sum ./
RUN go mod download

COPY . .
# 静态编译：关闭 CGO，去除调试符号表 (-s -w) 减小体积
# 若在 Apple Silicon (arm64) 本机构建并部署到 x86_64 Linux 服务器，需显式指定 GOARCH=amd64
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -ldflags="-s -w" -o /out/server ./cmd/api

# --- 第二阶段：极简安全运行阶段 ---
FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /app
COPY --from=builder /out/server /app/server

# 使用纯数字 UID:GID（distroless:nonroot 默认 65532），兼容 Kubernetes runAsNonRoot 策略
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/app/server"]
```

第一阶段生成的 Go 编译器与源码留在临时构建阶段，不会跟随 `COPY --from=builder` 进入最终镜像。最终得到的镜像体积通常只有十几到二十几 MB。

## 动手验证与容易忽略的细节

在含有 `cmd/api` 与 `go.mod` 的 Go 工程根目录执行本地构建与运行验证（本机架构测试时，可按需把 `GOARCH=amd64` 替换为本机架构，或使用 `docker buildx build --platform linux/amd64`）：

```sh 构建并验证非 root 运行与镜像体积
docker build -t goticket-api:lab .
docker images goticket-api:lab

# 绑定本机 127.0.0.1:18080，确认容器内非 root 用户运行
docker run --rm -p 127.0.0.1:18080:8080 goticket-api:lab
```

- **Distroless 无 Shell 的取舍**：`gcr.io/distroless/static-debian12` 移除了 `sh`、`bash` 和包管理器，能大幅减少容器被攻破后的横向移动风险，但也意味着**无法用 `docker exec -it ... sh` 进入容器调试**。日常排障应依靠标准输出日志与 `/metrics` 端点，确需进容器抓包或看文件时再挂载临时调试容器（如 `alpine`）。
- **跨平台编译陷阱**：在 M 系列 Mac（`arm64`）上不加 `GOARCH` 或 `--platform` 构建的镜像，推到常见的 `amd64` 云服务器运行时会报 `exec format error`。多架构发布前务必核对目标集群架构。
- **使用 `FROM scratch` 时的 CA 证书**：若比 distroless 更进一步采用空镜像 `FROM scratch`，必须手动从 `builder` 阶段拷贝 `/etc/ssl/certs/ca-certificates.crt`（否则 Go 发起外部 HTTPS 请求会报错 `x509: certificate signed by unknown authority`），若用到时区数据还需一并拷贝 `/usr/share/zoneinfo`（或使用 `import _ "time/tzdata"`）。

## 官方参考

- [Docker · Dockerfile 指令参考](https://docs.docker.com/reference/dockerfile/)
- [Docker · 多阶段构建指南](https://docs.docker.com/build/building/multi-stage/)
- [GoogleContainerTools · Distroless 镜像说明](https://github.com/GoogleContainerTools/distroless)
