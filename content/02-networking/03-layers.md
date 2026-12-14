---
id: '1.3'
title: 服务分层与无状态设计
summary: 掌握 Handler → Service → Repository 经典三层架构、面向接口的依赖注入，以及无状态服务横向扩展的核心铁律。
---

## 标准三层架构与依赖倒置

为了防止业务逻辑与 HTTP 框架、数据库驱动强耦合，服务端代码应严格划分为三层：**Handler 层**（解析 HTTP/gRPC 请求、参数校验、调用 Service、封装响应）、**Service 层**（纯业务逻辑、事务编排、权限校验，不感知 HTTP）、**Repository 层**（封装 SQL/Redis 数据读写）。Go 推崇在消费方（Service）定义最小接口，通过构造函数完成**依赖注入（DI）**，使核心业务逻辑无需启动真实数据库即可进行单元测试。

## 无状态服务怎样扩容

多副本部署时，把跨请求必须保留的会话、订单与文件放到可共享的存储。进程可以保留可重建的本地缓存。验证方法是让一次登录与下一次查单落到两个不同实例。

```go internal/user/service.go
package user

import (
	"context"
	"errors"
)

var ErrUserNotFound = errors.New("user not found")

type User struct {
	ID    int64
	Email string
}

// Repository 接口定义在 Service 层，实现依赖倒置（便于 Mock 单测）
type Repository interface {
	FindByID(ctx context.Context, id int64) (*User, error)
}

type Service struct {
	repo Repository
}

// NewService 通过构造函数显式注入依赖，杜绝全局单例变量
func NewService(repo Repository) *Service {
	return &Service{repo: repo}
}

func (s *Service) GetProfile(ctx context.Context, id int64) (*User, error) {
	if id <= 0 {
		return nil, errors.New("invalid user id")
	}
	return s.repo.FindByID(ctx, id)
}
```

## 容易忽略的细节

- 不要在 Service 层直接引入 `*gin.Context`，否则该业务逻辑无法被定时任务、消息队列消费者或 gRPC 接口复用。
- 避免使用包级全局变量（如全局 `var DB *sql.DB`），全局状态会导致并发测试互相污染且难以优雅关闭。

## 官方参考

- [Go · net/http](https://pkg.go.dev/net/http)
