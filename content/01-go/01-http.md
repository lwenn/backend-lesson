---
id: '0.1'
title: 从第一个 HTTP 接口开始
summary: GoTicket 是一个练习用的票务系统。先让它回答一次健康检查，之后再解决抢票时库存不够、订单重复和出票延迟的问题。
---

## 准备一个能运行的项目

安装 Go 和 Git，在空目录执行下面的命令。示例使用 Bash，Windows 可用 WSL 或 Git Bash。已有 Go 项目可以跳过初始化。第一节只依赖 Go 标准库。

```sh 初始化项目
go version
mkdir -p goticket/cmd/api
cd goticket
git init
go mod init goticket
```

## 写一个健康检查接口

把代码保存到 `cmd/api/main.go`。处理函数只返回一段 JSON，先确认进程、端口和路由正常。后面的 Gin 实战会替换这个入口。

```go cmd/api/main.go
package main

import (
    "io"
    "log"
    "net/http"
    "time"
)

func main() {
    mux := http.NewServeMux()
    mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
        w.Header().Set("Content-Type", "application/json")
        io.WriteString(w, `{"status":"ok"}`)
    })
    srv := &http.Server{
        Addr: "127.0.0.1:8080", Handler: mux,
        ReadHeaderTimeout: 5 * time.Second,
    }
    log.Fatal(srv.ListenAndServe())
}
```

## 验证第一次请求

在仓库根目录启动服务。另开一个终端发请求，检查状态码、Content-Type 和响应体。把路径改成 `/missing`，观察 404。停止进程后再试一次，解释为什么这次连 HTTP 状态码都没有。

```sh 本地验证
# 终端 A
go run ./cmd/api

# 终端 B
curl -i http://127.0.0.1:8080/healthz
curl -i http://127.0.0.1:8080/missing
```

## 从一个入口开始，按需拆分进程

先建 `cmd/api`，把 HTTP 解析、业务决策和持久化放在不同的包。学到异步出票时再加入 Worker 和推送网关。下面是项目演进后的参考布局。

```text goticket/ · 参考布局
goticket/
├── cmd/
│   ├── api/main.go            # HTTP API 服务入口
│   ├── worker/main.go         # MQ 异步出票消费 Worker 入口
│   └── gateway/main.go        # WebSocket 实时推送网关入口
├── internal/
│   ├── handler/               # HTTP 路由与参数校验 (Gin)
│   ├── service/               # 核心业务逻辑（下单、鉴权、库存）
│   ├── repository/            # PostgreSQL 与 Redis 数据访问 (pgx / go-redis)
│   ├── middleware/            # JWT 鉴权、限流、幂等性、TraceID、Prometheus 指标
│   └── model/                 # 数据模型与 DTO
├── migrations/
│   └── 001_init.sql           # 数据库版本化迁移脚本
├── deploy/
│   ├── docker/                # 多阶段 Dockerfile 与 docker-compose.yml
│   ├── nginx/                 # 反向代理、限流与 HTTPS 证书配置
│   ├── charts/                # Helm 模板与环境配置
│   └── k8s/                   # Deployment, Service, Ingress, HPA YAML
└── scripts/
    └── loadtest.js            # k6 高并发压测脚本
```

## 怎么使用这份手册

本手册假定你会编写程序、使用命令行和运行测试。第一次接触服务端，建议先走主线。遇到陌生的库可以到[组件库](#library)查适用场景和接入示例。想先看到订单如何从待处理变成已出票，可以运行[本地订单实验](https://github.com/lwenn/backend-lesson/tree/main/examples/booking)。

每完成一个实战，把代码、命令和观测结果放进同一个 Git 提交。点页面顶部的「项目实战」可以按交付物复习。每节末尾都有笔记区，适合记录你测到的数据。

| 进度 | 能独立完成的事 | 建议留存的证据 |
| --- | --- | --- |
| 第 1–3 模块 | 从空目录写出可测试的 HTTP 服务 | 一条 curl 记录和一个失败测试 |
| 第 4–6 模块 | 控制并发库存、处理重复订单、隔离用户数据 | 库存对账 SQL 和权限测试 |
| 第 7–10 模块 | 可靠出票、查询销售趋势、自动回归 | 重投记录、查询计划与测试结果 |
| 第 11–14 模块 | 打包、定位慢请求、发布并回退版本 | 看板、Trace、部署记录和复盘 |

## 容易忽略的细节

- 主线保留 PostgreSQL、Redis 和 RabbitMQ。MySQL 是数据库对照练习，Kafka 和 RocketMQ 用同一份事件做选修实验。ClickHouse 单独承担分析查询。可以按需启动，完成后关闭。

## 官方参考

- [Go · net/http](https://pkg.go.dev/net/http)
