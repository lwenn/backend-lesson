---
id: responses
title: HTTP 状态与统一错误契约
summary: 下单失败时接口却返回 HTTP 200 和一段错误文字，调用方和监控该怎么判断？先设计可观察的状态码与错误体契约。
---

## 先约定可观察的承诺

设计 HTTP API 时，状态码是给网关、监控、重试中间件和前端统一看的“机器语言”，不能全部返回 `200 OK` 然后在 JSON 里塞一个错误码了事。按**调用方下一步该怎么做**来选择状态码：

| HTTP 状态码 | 业务语义 | 调用方下一步动作 |
| --- | --- | --- |
| `201 Created` | 订单已持久化（状态可为 `PENDING`），附 `Location` 头 | 按 `Location` 查询出票进度 |
| `200 OK` | 查询成功，或同一幂等键重放命中已有结果 | 直接消费返回数据 |
| `400 Bad Request` | JSON 语法错或参数校验未通过 | 修正入参，**绝不重试** |
| `401` / `403` | 未认证（缺令牌/过期） / 已认证但无权限 | 重新登录 / 提示无权 |
| `409 Conflict` | 售罄、版本冲突或幂等键参数冲突 | 用响应 `code` 区分是售罄还是并发冲突 |
| `429` / `503` | 限流触发 / 下游依赖暂时不可用 | 按退避策略稍后重试 |
| `500 Internal Error` | 服务端未预期故障 | 保留 `request_id` 排查日志 |

同时规定统一的 JSON 响应包装结构，确保无论成功还是失败，前端和日志都能拿到一致的 `code`、`message` 和 `request_id`。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。下面的代码演示了统一响应辅助函数、成功创建订单时设置 `Location` 头和 `201`，以及先写状态再写正文的原则：

```go main.go
package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
)

type APIResponse struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	Data      any    `json:"data,omitempty"`
	RequestID string `json:"request_id,omitempty"`
}

func writeJSON(w http.ResponseWriter, status int, resp APIResponse) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status) // 必须在 Write 之前设置所有 Header 和状态码
	_ = json.NewEncoder(w).Encode(resp)
}

func main() {
	w := httptest.NewRecorder()
	w.Header().Set("Location", "/api/v1/orders/42")
	writeJSON(w, http.StatusCreated, APIResponse{
		Code:      "OK",
		Message:   "order created",
		Data:      map[string]any{"id": 42, "status": "PENDING"},
		RequestID: "r7",
	})
	fmt.Printf("status=%d location=%s\nbody=%s", w.Code, w.Header().Get("Location"), w.Body.String())
}
```

注意一个关键先后顺序：`http.ResponseWriter` 一旦调用 `Write` 写出正文，Go 就会锁定当前状态码（默认 `200`），此后无法再改写成 `500`。因此**必须等数据库事务确认提交成功后**，再调用 `writeJSON` 输出 `201`。

## 独立练习

如果处理器先调用 `w.Write` 写出了部分 JSON，随后发现事务提交失败，此时补调用 `w.WriteHeader(500)` 还有用吗？网络断在返回响应的路上时，`request_id` 和幂等键各有什么作用？

## 参考解答

没用，状态码在首次写出正文时就已经固化并发送，后续 `WriteHeader` 会被忽略。因此务必“先提交成功，再写响应”。如果服务端已经提交成功但响应在网络半路丢失，`request_id` 用来在日志里追踪单次 HTTP 尝试的耗时与错误，而客户端重试必须携带同一个**业务幂等键**来找回原订单，不能用 `request_id` 充当幂等键。

## 官方参考

- [RFC 9110 · HTTP 状态码标准定义](https://www.rfc-editor.org/rfc/rfc9110#section-15)
- [Go · http.ResponseWriter 写响应顺序文档](https://pkg.go.dev/net/http#ResponseWriter)
