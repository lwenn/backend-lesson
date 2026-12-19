---
id: '5.3'
title: WebSocket 实时推送
summary: 从轮询与 SSE 对比出发，掌握 WebSocket 握手与读写分离，构建分布式 Push Gateway 路由、心跳与 SeqID 防丢体系。
---

## 实时通信方案选型

订单异步提交后，页面需要第一时间收到「出票成功」的推送。工程上实现服务端主动通知主要有四种方式，选型取决于双向通信需求与连接开销：

| 方案 | 通信方向 | 实现机制 | 适用场景与局限 |
| --- | --- | --- | --- |
| 短轮询（Short Polling） | 单向（客户端拉） | 定时 `setInterval` 发 HTTP 请求查询订单 | 实现最简单，但大量无效空请求浪费带宽和数据库连接 |
| 长轮询（Long Polling） | 近似单向 | 服务端挂起 HTTP 请求直到有事件或超时 | 兼容性好，但每次返回后都要重建请求与走完整 HTTP 头 |
| SSE（Server-Sent Events） | 服务端 → 客户端单向 | 基于 HTTP 长连接流式输出 `text/event-stream` | 适合出票状态、行情播报等纯下行推送，原生支持自动重连 |
| WebSocket | 全双工双向 | HTTP 升级后的独立 TCP 长连接帧协议 | 适合双向心跳、客户端即时确认（ACK）、聊天室与互动弹幕 |

如果前端只需被动接收「订单已出票」且不需上行确认，[SSE](#read/sse) 往往比 WebSocket 更轻量；当需要双向信令、多端连接路由和精细化序号确认时，再升级到 WebSocket 网关集群。

## HTTP 101 握手升级与帧基础

WebSocket 复用了 HTTP 的 `80`/`443` 端口穿透防火墙。连接建立先从一次普通的 HTTP `GET` 请求开始，带上 `Upgrade: websocket` 和握手密钥；服务端验证身份并返回 `101 Switching Protocols` 后，同一条 TCP 连接就切换为轻量级二进制帧（Frame）通信：

```text HTTP 升级握手与帧类型
  Client                                    Push Gateway
    │  GET /ws?ticket=... HTTP/1.1              │
    │  Upgrade: websocket                       │
    │  Connection: Upgrade                      │
    │  Sec-WebSocket-Key: dGhlIHNhbXBsZQ==      │
    ├──────────────────────────────────────────▶│ 校验短期 Ticket / Token
    │  HTTP/1.1 101 Switching Protocols         │
    │  Upgrade: websocket                       │
    │  Sec-WebSocket-Accept: s3pPLMBi...        │
    │◀──────────────────────────────────────────┤
    │                                           │
    │◀═══ Data Frame (Text/Binary: 推送消息) ═══│
    │◀═══ Control Frame (Ping / Pong / Close) ══│ 底层保活与优雅关闭
```

协议把帧分为**数据帧**（文本或二进制业务载荷）和**控制帧**（`Ping`、`Pong`、`Close`）。因为 NAT 网关或负载均衡器经常在 60~120 秒无流量后悄然掐断空闲 TCP 连接，应用层必须定期收发 `Ping`/`Pong` 保活并结合写超时剔除半开死连接。

## 最小 Go WebSocket 服务（鉴权与读写分离）

在 Go 中实现单条 WebSocket 连接，最容易踩的两个坑是：**把长生命周期的鉴权直接塞在未校验的 URL 参数里**，以及**多个协程同时调用连接写方法触发并发写 panic**。正确做法是在握手前验证一次性的短期授权票据（Ticket）或授权头，并在连接内拆分「独立读协程 + 独立写协程（通过有界 `send` channel 串行写入）」。

```go internal/gateway/conn.go · 读写分离与 Ping/Pong 保活示例
// 假设已使用标准/主流 WebSocket 库完成 101 升级，得到 conn
// 1. 握手前先完成用户鉴权（如校验一次性的 ws_ticket），拿到 userID
func serveWS(ctx context.Context, conn WSConn, userID int64, connID string) {
	sendCh := make(chan []byte, 64) // 有界发送队列：防止慢客户端拖垮网关内存
	defer close(sendCh)

	// 注册路由与下线清理（按唯一 connID 清理，避免误删用户其他设备连接）
	registerRoute(ctx, userID, connID)
	defer unregisterRoute(context.Background(), userID, connID)

	go writePump(ctx, conn, sendCh)
	readPump(ctx, conn) // 阻塞读取客户端 Ack 与 Pong，断开后退出并触发 defer
}

func writePump(ctx context.Context, conn WSConn, sendCh <-chan []byte) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			_ = conn.WriteClose()
			return
		case payload, ok := <-sendCh:
			if !ok {
				return
			}
			_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if err := conn.WriteText(payload); err != nil {
				return // 写超时或断线，退出由读循环收尾
			}
		case <-ticker.C:
			_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if err := conn.WritePing(); err != nil {
				return
			}
		}
	}
}
```

这里的 `sendCh` 容量设为 `64`：如果某个弱网客户端一直收不完消息导致队列满，网关必须果断丢弃该连接并让客户端重连走补拉流程，而不能无限制缓存消息把整个网关打到 OOM。

## 分布式 Push Gateway 与路由表清理

当在线用户数突破单机上限时，需要独立部署无状态业务服务与有状态的推送网关集群（Push Gateway），并借助 Redis 维护「用户连接落在哪台网关」的路由表，以及在用户完全离线时降级到移动端离线推送：

```text 在线 Push Gateway + 离线推送混合架构
  Worker（出票完成）
     │  查询 Redis: HGETALL route:user:42
     ├─ 有路由 {"conn-17": "gw-03", "conn-21": "gw-05"} ──▶ gRPC 定向发给 gw-03 / gw-05 ──▶ WebSocket 下推
     └─ 无路由（用户不在线）──────────────────────────────▶ 离线推送队列 ──▶ APNs / FCM / 厂商通道
```

多端登录（手机连 `gw-03`、电脑连 `gw-05`）和异常断网会引发**僵尸路由**问题，必须注意三点防护：

- **精细粒度哈希键**：使用 `HSET route:user:{uid} {connID} {gatewayAddr}` 存储多条连接，下线时执行 `HDEL route:user:{uid} {connID}`，绝不能直接 `DEL route:user:{uid}` 把用户在另一台设备上刚建好的新连接一起删掉。
- **路由 TTL 与心跳续期**：如果网关节点突然 `SIGKILL` 宕机来不及执行 `HDEL`，路由就会变成僵尸记录。给 `route:user:{uid}` 设置合理过期时间（如 90 秒）并在网关收到 `Pong` 时续期，或在 `gw-03` 发现 `connID` 不存在时通过 gRPC 返回 `NotFound` 触发发送方删掉该条无效路由。

## SeqID 连续确认与断线补拉

收到网关的 `Pong` 只证明 TCP 通道还通着，不代表用户真正拿到了第 `42` 号出票通知。可靠推送需要应用层为每个用户的消息流分配严格递增的序号 `SeqID`：

1. 客户端把**已连续收到的最大序号**（例如 `last_seq = 40`）持久化在本地。
2. 如果因为瞬间闪断只收到了 `41` 和 `43`（中间缺了 `42`），客户端的连续确认水位只能停留在 `41`，绝不能直接上报 `43` 掩盖缺口。
3. 重连到新网关后，客户端携带 `after_seq = 41` 发起补拉，服务端从消息收件箱按序补发 `42`、`43`（用 `msg_id` 去重）。如果历史窗口已经被清理，则回落到直接查询订单当前最新状态。

## 容易忽略的细节

- **单机项目无需过早拆分网关**：连接数在一万以内时，业务 API 与 WebSocket 可以先合并部署，但仍应从第一天就约定好读写分离、心跳周期、指数退避重连和基于 `SeqID` 的断线补拉契约。
- **先写业务事实再推通知**：通知只是状态的搬运工，哪怕在线与离线推送双双失败，用户重新打开订单页查主库也必须能看到完整的 `ISSUED` 状态。

## 官方参考

- [IETF RFC 6455 · WebSocket 协议规范](https://datatracker.ietf.org/doc/html/rfc6455)
- [MDN · WebSocket 客户端 API 文档](https://developer.mozilla.org/zh-CN/docs/Web/API/WebSocket)
- [coder/websocket · Go WebSocket 库文档](https://pkg.go.dev/github.com/coder/websocket)
