---
id: '1.3'
title: 服务分层与无状态设计
summary: 用 GoTicket 订单接口落地 Handler → Service → Repository 三层架构与依赖倒置，理解无状态服务为什么能水平扩容。
---

## 标准三层架构与依赖倒置

如果把路由解析、库存判断和 SQL 语句全堆在一个 Handler 函数里，很快就会既没法做单元测试，也无法被定时任务或消息队列复用。Go 服务端工程通常按职责拆成三层：

```text GoTicket 三层架构与依赖倒置方向
[Handler 层: internal/handler]     (解析 HTTP/JSON、提取 user_id、映射 HTTP 201/409)
          │ 调用
          ▼
[Service 层: internal/service]     (纯业务规则、事务编排；自己定义 OrderRepository 接口！)
          ▲ 实现接口 (依赖倒置)
          │
[Repository 层: internal/repository] (只负责 PostgreSQL / Redis 读写，不掺杂业务决策)
```

核心原则是**依赖倒置**：`OrderRepository` 接口写在 **调用方（Service 层）** 而不是底层数据库包里，并且 **Service 层严禁引入 `*gin.Context`**。这样一来，单元测试不需要启动 PostgreSQL，只需传一个假仓储实现就能完整测试订单业务规则；同一个 `OrderService` 也能直接被后面的后台 Worker 复用。

## 无状态服务怎样扩容

横向多开几个 API 实例（A 和 B）时，如果实例 A 把登录会话或新建订单只存在自己进程内的 `map` 里，买家下次请求被负载均衡转到实例 B 就会查不到！**无状态服务**要求：所有跨请求必须保留的事实（订单、库存、会话）全部下沉到 PostgreSQL / Redis 等共享存储，进程本身只保留可丢弃、可重建的本地缓存。

下面用 GoTicket 订单服务演示消费方定义接口与服务逻辑的最小写法：

```go internal/service/order.go
package service

import (
	"context"
	"errors"
)

var (
	ErrInvalidOrder = errors.New("invalid order argument")
	ErrSoldOut      = errors.New("event sold out")
)

type Order struct {
	ID      int64
	UserID  int64
	EventID int64
	Status  string
}

// OrderRepository 定义在 Service 层（依赖倒置），方便单测用内存实现替换真实数据库
type OrderRepository interface {
	CreatePending(ctx context.Context, userID, eventID int64, idemKey string) (*Order, error)
}

type OrderService struct {
	repo OrderRepository
}

func NewOrderService(repo OrderRepository) *OrderService {
	return &OrderService{repo: repo}
}

func (s *OrderService) PlaceOrder(ctx context.Context, userID, eventID int64, idemKey string) (*Order, error) {
	if userID <= 0 || eventID <= 0 || idemKey == "" {
		return nil, ErrInvalidOrder
	}
	return s.repo.CreatePending(ctx, userID, eventID, idemKey)
}
```

把下单请求打到实例 A，随后把查单请求打到实例 B。只要 `OrderRepository` 把数据写进共享的 PostgreSQL，A 和 B 就能各自维护自己的连接池并读到同一笔订单。

## 容易忽略的细节

- 避免使用包级全局变量（如 `var GlobalDB *pgxpool.Pool`）：全局状态会导致并发测试互相污染，也很难在优雅关闭时控制释放顺序。
- 下一节会专门把 `Repository → Service → Handler` 的组装过程收拢到 `main.go` 组合根里。

## 官方参考

- [Go · Effective Go 接口与解耦](https://go.dev/doc/effective_go#interfaces)
- [Twelve-Factor App · 无状态进程原则](https://12factor.net/processes)
