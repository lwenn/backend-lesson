---
id: wiring
title: 构造函数与依赖注入
summary: 上一节分出了三层，谁负责把它们组装到一起并管好启动和关闭顺序？用组合根和构造函数消除全局依赖。
---

## 组合根管理生命周期

分出 `Handler → Service → Repository` 三层之后，还有一个现实问题：各层都不该自己去 `os.Getenv` 或新建数据库连接池，否则每次调用都开新连接，写单元测试也离不开真实数据库。

工程上把所有“创建资源 → 注入组装 → 优雅释放”的动作集中到 `cmd/api/main.go`——称为**组合根（Composition Root）**：

```text 组合根装配与关闭顺序
启动时（自底向上组装）:
  1. 解析配置 Config
  2. 创建底层连接池 Pool / Redis
  3. repo := NewOrderRepo(Pool)
  4. svc  := NewOrderService(repo)
  5. hdl  := NewOrderHandler(svc)

退出时（自顶向下关闭）:
  先停 HTTP 服务等待在途请求完成 ──▶ 最后再 Pool.Close()
```

这样既让业务层只关心自己声明的接口（测试时可以传入返回固定值或模拟超时的内存替身），又让连接池整个进程只创建一次、在所有请求退出后统一释放。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。下面的程序演示了用构造函数 `NewOrderService(StockLookup)` 装配业务层，并分别注入“返回模拟超时的替身”和“返回有票的内存实现”：

```go main.go
package main

import (
	"context"
	"errors"
	"fmt"
)

type StockLookup interface {
	Available(ctx context.Context, eventID int64) (int, error)
}

type OrderService struct {
	stock StockLookup
}

func NewOrderService(stock StockLookup) *OrderService {
	return &OrderService{stock: stock}
}

func (s *OrderService) CanReserve(ctx context.Context, eventID int64) (bool, error) {
	n, err := s.stock.Available(ctx, eventID)
	if err != nil {
		return false, err // 保留底层故障原因，不伪装成“已售罄”
	}
	return n > 0, nil
}

type stubStock struct {
	n   int
	err error
}

func (s stubStock) Available(context.Context, int64) (int, error) { return s.n, s.err }

func main() {
	svcErr := NewOrderService(stubStock{err: errors.New("db timeout")})
	fmt.Println(svcErr.CanReserve(context.Background(), 42))

	svcOK := NewOrderService(stubStock{n: 3})
	fmt.Println(svcOK.CanReserve(context.Background(), 42))
}
```

运行后第一组返回 `false db timeout`，第二组返回 `true <nil>`。测试业务判断时完全不需要启动真实数据库。

## 独立练习

如果把上面的测试替身改成返回 `n=0, err=nil`（真正售罄），它和返回 `n=0, err=errors.New("db timeout")` 都不允许下单，为什么 HTTP 层必须返回不同的状态码？缓存结果时该如何区分？

## 参考解答

前者查询成功且确定售罄，应返回 `409 Conflict`；后者根本没查到真实库存（基础设施异常），应返回 `503 Service Unavailable`。如果把数据库超时错误当成“售罄 0 张”并写进缓存，依赖恢复后买家仍会长期看到假售罄提示。

## 官方参考

- [Go · Effective Go 构造函数与复合字面量](https://go.dev/doc/effective_go#composite_literals)
- [Go · 依赖注入与包设计惯例](https://go.dev/doc/effective_go#interfaces)
