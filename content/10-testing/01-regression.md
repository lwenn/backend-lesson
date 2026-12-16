---
id: tests
title: 从单元测试到接口回归
summary: 把库存约束、权限条件和返回码分别放在最便宜且能发现错误的测试里。
---

## 按失败影响选测试

给下单功能补测试时，先列出一旦出错会造成的后果。负数票量使库存增加，属于计算规则错误。未登录仍能下单，涉及请求处理链。两个实例同时卖出最后一张，则要验证数据库条件更新。每个问题需要的最小真实环境不同，选择合适的层次能让失败时的位置更明确。

业务层可以替换仓库接口，SQL 约束与行锁需要真实事务。集成测试使用独立数据库和确定的种子数据。

| 测试层次 | 练习输入 | 断言 |
| --- | --- | --- |
| 单元测试 | 数量为 0、负数或最后一张 | 错误分类与剩余库存 |
| HTTP 测试 | 缺令牌、无权限、重复请求 | 状态码和响应体 |
| 集成测试 | 并发扣减或回滚 | 有效订单与库存守恒 |
| 端到端 | 提交订单后重启 Worker | 事件最终只产生一次出票 |

## 用 httptest 测真实路由

把 Gin 入口中创建路由的部分提取成 `newRouter() http.Handler`，确保 main 和测试调用同一个构造函数。补一个 /missing 的 404 用例，再为登录接口增加失败场景。

```go cmd/api/main_test.go · 需要提取 newRouter
package main

import (
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestHealth(t *testing.T) {
    w := httptest.NewRecorder()
    req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
    newRouter().ServeHTTP(w, req)
    if w.Code != http.StatusOK {
        t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
    }
}
```

在 GoTicket 练习项目根目录执行 `go test ./cmd/api -run TestHealth -v`。响应为 200 只能说明路由可达。继续检查 Content-Type 并解码 JSON，防止错误页面也被当作成功。将健康检查路径临时改名再运行，确认测试确实覆盖了真实路由。

## 官方参考

- [Go · 编写测试](https://go.dev/doc/tutorial/add-a-test)
- [Go · 竞态检测](https://go.dev/doc/articles/race_detector)
