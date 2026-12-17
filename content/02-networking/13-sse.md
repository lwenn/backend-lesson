---
id: sse
title: SSE 与断线续传
summary: 出票结果只需服务端单向推给浏览器，系统掌握 SSE 协议字段、EventSource 重连机制、游标补拉与代理缓冲坑。
---

## SSE 文本协议字段与原生重连机制

当需求只是“下单返回 `PENDING` 后，等后台出票完成立刻通知浏览器更新页面”时，用 WebSocket 往往杀鸡用牛刀。**SSE（Server-Sent Events）**就是一条保持不关闭的普通 HTTP 响应（`Content-Type: text/event-stream`），服务端往里持续追加 UTF-8 文本事件并立即 `Flush()`。

一条标准 SSE 消息支持 4 个字段及注释心跳，**以两个换行 `\n\n`（空行）标志着一条事件完整结束**：

```text SSE 标准协议格式与断点续传机制
服务端写出:
  : ping\n\n                    <-- 冒号开头是注释行！用于定期发心跳防网关断开，客户端会忽略
  retry: 3000\n                 <-- 告诉浏览器断线后等 3000ms 再自动重连
  id: 42\n                      <-- 游标编号，浏览器自动记下最后一个 id
  event: ticket\n               <-- 事件类型名，前端可通过 addEventListener("ticket", ...) 监听
  data: {"status":"ISSUED"}\n\n <-- 事件数据载荷，空行触发客户端回调！

网络闪断重连时:
  浏览器内置 EventSource 自动重新发起 GET 请求，并在请求头带上: Last-Event-ID: 42
  服务端检查 42:
    ├── 若历史流保留了 >= 43 的事件 ──▶ 按 id > 42 补发漏掉的事件，再切入实时推送
    └── 若历史只留到 50..100（43~49 已清理）──▶ 先推一条最新完整订单快照，再从新游标继续！
```

## 必须避开的两个服务端工程坑

1. **反向代理响应缓冲**：Nginx 等代理默认会攒够一块缓冲区才转给浏览器，导致你的 SSE 消息卡在代理内存里死活不出现。服务端**必须设置响应头 `X-Accel-Buffering: no` 和 `Cache-Control: no-cache`**，并且每次写入事件后显式 `Flush()`。
2. **`http.Server.WriteTimeout` 强杀长连接**：如果全局服务端设了 `WriteTimeout: 30s`，30 秒一到 Go 就会直接掐断 SSE 连接！对 SSE 路由需在处理器内使用 `http.NewResponseController(w).SetWriteDeadline(time.Time{})` 取消总写死限（改为每次写出前设短写超时，防死连接卡住发送协程）。

## 动手验证

保存为独立完整的 `main.go` 并执行 `go run main.go`（Go 1.23+）。该服务端实现了：定期心跳注释、支持 `Last-Event-ID` 断点续传、每次 `Flush()` 推送，并在客户端断开（`r.Context().Done()`）时立刻退出循环：

```go main.go
package main

import (
	"fmt"
	"log"
	"net/http"
	"strconv"
	"time"
)

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /events", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("X-Accel-Buffering", "no") // 禁用 Nginx 等代理缓冲

		rc := http.NewResponseController(w)
		_ = rc.SetWriteDeadline(time.Time{}) // 解除全局 WriteTimeout，避免 30s 后被强杀

		startID := 41
		if last := r.Header.Get("Last-Event-ID"); last != "" {
			if n, err := strconv.Atoi(last); err == nil {
				startID = n + 1
			}
		}

		// 发送重连建议间隔与起始注释心跳
		fmt.Fprint(w, "retry: 3000\n: connected\n\n")
		_ = rc.Flush()

		for id := startID; id <= 43; id++ {
			select {
			case <-r.Context().Done():
				return // 客户端断开，停止推送释放 Goroutine
			case <-time.After(400 * time.Millisecond):
				// Go 字符串内必须写单反斜杠 \n 才是真实换行符
				fmt.Fprintf(w, "id: %d\nevent: ticket\ndata: {\"seq\":%d,\"status\":\"ISSUED\"}\n\n", id, id)
				if err := rc.Flush(); err != nil {
					return
				}
			}
		}
	})

	log.Fatal(http.ListenAndServe("127.0.0.1:8080", mux))
}
```

另开终端用 `curl -N`（关闭客户端本地缓冲）测试实时接收，以及带上 `Last-Event-ID: 41` 模拟重连补拉 `42` 和 `43`：

```sh
curl -N http://127.0.0.1:8080/events
curl -N -H "Last-Event-ID: 41" http://127.0.0.1:8080/events
```

## 独立练习

1. 客户端上次收到的 `id` 是 `42`，但服务端事件历史表为了省内存只保留到从 `50` 开始的近期事件。此时直接从 `50` 开始推给重连客户端会有什么后果？该如何设计兜底方案？
2. 浏览器原生 `EventSource` 对象有个局限：默认不支持自定义 `Authorization: Bearer ...` 请求头。在需要登录鉴权的业务里通常怎么解决？

## 参考解答

1. 直接从 `50` 开始会永久漏掉 `43~49` 的状态变迁（例如订单在这期间已经取消或出票）。服务端检测到 `lastID < oldestRetainedID - 1` 时，应先推送一条带有最新权威状态和当前版本号的完整快照事件（或提示客户端调用订单详情接口全量刷新），再从新游标接着推增量。
2. 常见做法是：先通过普通的带 `Authorization` 头的 POST 接口向服务端换取一个**一次性、超短有效期（如 30 秒）的随机 `sse_ticket`**，再让 `EventSource` 连 `/events?ticket=...`（或使用同站 `HttpOnly` Cookie 会话鉴权、或前端用 `fetch` 流式读取响应体手动解析 SSE 文本）。

## 官方参考

- [WHATWG · Server-Sent Events 协议规范](https://html.spec.whatwg.org/multipage/server-sent-events.html)
- [Go · http.ResponseController.SetWriteDeadline 文档](https://pkg.go.dev/net/http#ResponseController.SetWriteDeadline)
