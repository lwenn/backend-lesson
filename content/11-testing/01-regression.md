---
id: tests
title: 从单元测试到接口回归
summary: 把库存约束、权限条件和返回码分别放在最便宜且能发现错误的测试里。
---

## 按失败影响选测试

> 工作目录：在 GoTicket 工程根目录操作，主要涉及 `internal/ticket` 与 `cmd/api`。

给下单功能补测试时，先列出一旦出错会造成的后果。负数票量使库存增加，属于计算规则错误，适合放在纯内存单元测试里；未登录仍能下单，涉及中间件与路由链，适合用 `httptest` 验证；两个实例同时卖出最后一张票，则必须经过真实数据库事务与条件更新。不同问题所需的最小真实环境不同，把测试放在恰当的层次，失败时定位才足够快且明确。

```text 测试金字塔（自底向上：速度由快到慢，环境由轻到重）
            /\
           /  \      E2E 端到端：下单 -> 队列 -> Worker 出票（秒级，全套进程）
          /----\
         /      \    集成测试：Repository + 真实 PostgreSQL / Redis（百毫秒级）
        /--------\
       /          \  契约测试：httptest + newRouter() + 替身仓储（毫秒级）
      /------------\
     /              \ 单元测试：internal/ticket 纯内存规则（微秒级，数量最多）
    ------------------
```

四层测试各司其职，不要用昂贵的端到端测试去穷举参数校验，也不要指望纯内存单元测试替代数据库唯一约束：

| 测试层次 | 所在目录 | 练习输入 | 关键断言 |
| --- | --- | --- | --- |
| 单元测试 | `internal/ticket` | 数量为 0、负数或最后一张 | 错误分类与剩余库存 |
| HTTP 契约测试 | `cmd/api` | 缺令牌、无权限、404 路径、重复键 | 状态码、Content-Type 与 JSON 响应体 |
| 数据库集成测试 | `internal/repository` | 并发扣减、唯一键冲突或事务回滚 | SQLSTATE 错误码、有效订单与库存守恒 |
| 端到端测试 | 全链路容器/进程 | 提交订单后重启 Worker | 最终只产生一次出票 |

## 用 newRouter() 与 httptest 测真实路由

如果直接在 `main()` 里用 `http.NewServeMux()` 或 `gin.Default()` 注册全部路由并调用 `ListenAndServe`，测试就无法绕过端口绑定。正确的组织方式是把路由装配提取为独立的 `newRouter() http.Handler` 函数：`main()` 只负责读取配置、建立监听并传入这个处理器，而 `cmd/api/main_test.go` 则直接对 `newRouter()` 调用 `ServeHTTP`。

```go cmd/api/router.go
package main

import (
	"encoding/json"
	"net/http"
)

// newRouter 供 main() 与测试共用，保证测试覆盖真实路由与中间件链。
func newRouter() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(map[string]string{"status": "ok"})
	})
	return mux
}
```

在同目录创建 `cmd/api/main_test.go` 后，无需启动监听端口，用 `httptest.NewRequest` 与 `httptest.NewRecorder` 即可把请求完整送进路由器。除了检查状态码为 `200`，还要解析 JSON 防止反代或默认错误页浑水摸鱼，并顺手补一条未注册路径 `/missing` 返回 `404` 的回归用例：

```go cmd/api/main_test.go
package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHealthAndNotFound(t *testing.T) {
	router := newRouter()

	t.Run("healthz ok", func(t *testing.T) {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
		router.ServeHTTP(w, req)

		if w.Code != http.StatusOK {
			t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
		}
		if ct := w.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") {
			t.Fatalf("unexpected content-type: %s", ct)
		}
		var body map[string]string
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil || body["status"] != "ok" {
			t.Fatalf("unexpected body: %s, err=%v", w.Body.String(), err)
		}
	})

	t.Run("missing route returns 404", func(t *testing.T) {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/missing", nil)
		router.ServeHTTP(w, req)

		if w.Code != http.StatusNotFound {
			t.Fatalf("want 404, got %d", w.Code)
		}
	})
}
```

在 GoTicket 工程根目录执行 `go test ./cmd/api -run TestHealthAndNotFound -v`。可以把 `/healthz` 临时改成 `/health` 再跑一遍，确认测试立刻报错，从而验证用例确实打在了真实路由函数上。后续接入登录鉴权与下单处理器时，也同样把依赖的接口注入 `newRouter(...)` 中测试失败路径。

## 官方参考

- [Go · 编写测试](https://go.dev/doc/tutorial/add-a-test)
- [Go · testing 标准库文档](https://pkg.go.dev/testing)
- [Go · net/http/httptest 标准库文档](https://pkg.go.dev/net/http/httptest)
