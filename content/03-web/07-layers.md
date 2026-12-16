---
id: '1.3'
title: 服务分层与无状态设计
summary: 掌握 Handler → Service → Repository 经典三层架构、面向接口的依赖注入，以及无状态服务横向扩展的核心铁律。
---

## 标准三层架构与依赖倒置

为了防止业务逻辑与 HTTP 框架、数据库驱动强耦合，本例按三种职责拆分：**Handler 层**（解析 HTTP/gRPC 请求、参数校验、调用 Service、封装响应）、**Service 层**（纯业务逻辑、事务编排、权限校验，不感知 HTTP）、**Repository 层**（封装 SQL/Redis 数据读写）。Go 推崇在消费方（Service）定义最小接口，通过构造函数完成**依赖注入（DI）**，使核心业务逻辑无需启动真实数据库即可进行单元测试。

一笔创建订单请求进入 Handler 时，先从已验证的会话读取用户，从 JSON 读取场次，再构造普通参数。Service 决定能否预订，以及扣减和写单是否需要一起提交。Repository 执行参数化查询，报告库存冲突或数据库错误。最后由 Handler 把业务结果翻译成 HTTP 响应。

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

把下单请求交给实例 A，把查询交给实例 B。若 A 只把订单保存到本地 map，B 就会报告订单不存在。将必须共享的状态落到数据库后，A 和 B 可以各自维护连接池。示例中服务只依赖查找用户的能力，因此单元测试可以注入一个返回指定用户或错误的实现。

## 容易忽略的细节

- 不要在 Service 层直接引入 `*gin.Context`，否则该业务逻辑无法被定时任务、消息队列消费者或 gRPC 接口复用。
- 避免使用包级全局变量（如全局 `var DB *sql.DB`），全局状态会导致并发测试互相污染且难以优雅关闭。

## 官方参考

- [Go · net/http](https://pkg.go.dev/net/http)
