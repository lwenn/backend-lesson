---
id: http-version
title: HTTP/1.1 到 HTTP/2 与 HTTP/3 演进
summary: 搞懂 HTTP/1.1 的队头阻塞、HTTP/2 的二进制帧/多路复用/HPACK 压缩，以及 HTTP/3 QUIC 为什么能解决丢包连坐问题。
---

## 为什么 HTTP/1.1 还要再升级到 HTTP/2 和 HTTP/3

上一课的 HTTP/1.1 Keep-Alive 省掉了重复握手，但它有一个结构性死穴：**同一条 TCP 连接上，请求和响应必须一问一答严格排队**。如果第一个请求是耗时 2 秒的导出报表，排在后面的 30ms 订单查询即使早就处理好了，也只能干等报表发完才能出发（即使开启很少使用的 HTTP/1.1 管线化，响应依然必须按序返回）。浏览器为了绕开它，只能对同一域名硬开 6 条并行 TCP 连接。

**HTTP/2** 与 **HTTP/3** 用完全不同的思路打破了这个瓶颈：

```text HTTP/1.1 vs HTTP/2 vs HTTP/3 核心结构对比
1. HTTP/1.1 (文本行 + 单通道串行):
   [ 请求1: 2s慢报表 ] ────▶ [ 请求2: 30ms查单 ]   (应用层队头阻塞：只能开多条 TCP 绕开)

2. HTTP/2 (单条 TCP 上拆分成二进制帧，按 Stream ID 交错复用):
   [Stream1 HEADERS][Stream3 HEADERS][Stream1 DATA][Stream3 DATA 完成!]
   ├── 优点: 1条连接并发上百个流！Stream 3 无需等 Stream 1，可直接先返回！
   └── 死穴: 底层仍共用 1 条 TCP 流；若网络丢了 1 个 TCP 包，OS 内核会卡住整条连接等重传，
             所有流（哪怕 Stream 3 的包已全到）全部停顿 ──▶【TCP 层队头阻塞】！

3. HTTP/3 (基于 UDP 的 QUIC 协议):
   ├── 内置 TLS 1.3，握手与建连合并（仅 1-RTT，恢复会话可 0-RTT！）
   ├── 每个流在 QUIC 层独立编号重传：Stream 1 丢包只卡 Stream 1，Stream 3 照常交付！
   └── 用 Connection ID 代替四元组：手机从 Wi-Fi 切到 5G 换了 IP，连接不断！
```

## HTTP/2 的关键机制：帧、流与 HPACK 头部压缩

读懂三个核心概念，就能看透 HTTP/2 的性能优势和边界：
- **二进制帧与流（Frame & Stream）**：HTTP/2 不再按文本空行切报文，而是切成一个个带有长度和 `Stream ID` 的二进制帧（`HEADERS` 存头部、`DATA` 存正文、`SETTINGS` 协商最大并发流如 `100`、`WINDOW_UPDATE` 做流级流量控制）。
- **HPACK 头部压缩**：HTTP/1.1 每次请求都要把几百字节一模一样的 `Cookie`、`Authorization`、`User-Agent` 纯文本重复发一遍；HTTP/2 两端维护静态+动态字典表，第二次发相同头部只需传 1 个字节的索引编号，大幅节省带宽。
- **Go 中的无缝支持**：只要 Go 服务端启用了 HTTPS（或客户端在 `http.Transport` 设了 `ForceAttemptHTTP2: true`），TLS 握手里的 `ALPN` 就会自动协商出 `h2`；但注意，如果单条 HTTP/2 连接并发达到 `MaxConcurrentStreams` 上限，多余请求会在客户端排队，或者像 gRPC 高并发场景那样需要适当多建几条连接分摊。

| 对比维度 | HTTP/1.1 | HTTP/2 | HTTP/3 (QUIC) |
| --- | --- | --- | --- |
| 传输层协议 | TCP（纯文本） | TCP（二进制帧） | UDP + QUIC（二进制帧） |
| 建连 + TLS 耗时 | 1 RTT TCP + 1~2 RTT TLS | 1 RTT TCP + 1 RTT TLS 1.3 | **合并为 1 RTT（已知服务端可 0 RTT）** |
| 应用层多路复用 | 不支持（需开多连接） | 支持（受 `MaxConcurrentStreams` 限制） | 支持（流级独立交付） |
| 丢包队头阻塞 | 应用层 + TCP 层均有 | 应用层消除，**TCP 层仍存在** | **彻底消除跨流队头阻塞** |

## 案例推演与生产排查

假设 10 个订单详情查询各耗时 50ms，1 个导出报表耗时 2 秒：
- 在 HTTP/1.1 单连接下，报表排在队首会导致最后 1 个查询拖到 **2.5 秒**；
- 切到 HTTP/2 后，10 个查询可在报表执行期间交错发帧并在约 **50ms** 返回；
- **但千万注意**：如果这 10 个查询和报表在服务端都争抢同一个数据库连接池，或者网络本身存在 3% 的高丢包率，升级 HTTP/2 后**尾延迟反而可能不如多条 HTTP/1.1 连接**——因为 HTTP/2 所有请求挤在一条 TCP 上，一个包丢了大家一起等重传，而且所有流依然共用一个拥塞控制窗口。

## 独立练习

你在项目里开启了 HTTP/2（`ForceAttemptHTTP2: true`），监控显示服务器上的 TCP 连接数大幅下降了，但 P99 尾延迟不仅没降、在移动弱网用户侧还略微升高了。请列出至少三条需要立刻排查的方向。

## 参考解答

① 确认协商协议和并发流上限：检查是否真跑在 `h2` 上、以及服务端 `SETTINGS_MAX_CONCURRENT_STREAMS` 是否设得太小导致流在客户端排队；② 检查弱网丢包与 TCP 重传率：高丢包环境下 HTTP/2 单连接受 TCP 队头阻塞影响极重，面向公网移动端应评估在边缘网关/CDN 开启 HTTP/3（QUIC）；③ 排查服务端业务资源争用（如数据库连接池耗尽或行锁排队），传输层并发度再高也解不开后端数据库排队。

## 官方参考

- [RFC 9113 · HTTP/2 二进制帧与多路复用规范](https://www.rfc-editor.org/rfc/rfc9113)
- [RFC 9114 · HTTP/3 与 QUIC 传输规范](https://www.rfc-editor.org/rfc/rfc9114)
- [Cloudflare · HTTP/2 与 HTTP/3 核心差异解析](https://www.cloudflare.com/zh-cn/learning/performance/http2-vs-http3/)
