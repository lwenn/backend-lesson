---
id: '5.2'
title: 分布式定时任务与 Webhook 安全集成
summary: 解决多实例 Cron 重复扫描问题，掌握外部接口的超时熔断控制与 Webhook 验签防重放。
---

## 多实例 Cron 如何避免重复执行

如果在每个 API 进程内启动一个整点定时器，部署 3 个副本后就会有三台机器各自看着本机时钟去扫同一批过期订单。工程上通常从三类方案中选择：

| 方案 | 协调机制 | 适用场景与注意要点 |
| --- | --- | --- |
| 独立调度器（如 Kubernetes CronJob） | 由集群控制面单点触发任务 Pod | 适合分钟级以上离线巡检；仍需为超长任务配置并发策略（`Forbid`） |
| 数据库批次键抢占 | 按逻辑批次号（如 `20261217-14`）向批次表插入唯一主键 | 无额外调度组件依赖，适合与业务库紧密关联的定时对账 |
| 分布式租约锁 | 启动前抢占带 TTL 的租约并定期续期 | 适合秒级驻留调度进程；进程卡顿时需要靠版本或租约防止重叠 |

即便只有一个实例成功抢占到了本轮调度权，它也可能在扫到一半时崩溃重启。因此定时扫表任务必须配合游标分页与幂等条件更新（如仅取消仍处于 `PENDING` 且已过期的订单），保证新接手的实例重跑同一批次不会产生重复退票。

## 外部服务超时与熔断隔离

假设每秒发送 100 条出票或短信通知，正常每次外部调用耗时 50ms，根据负载规律，系统里同时只有约 5 个请求在途。一旦外部通道发生故障，每次调用拖到 3 秒才超时，短短几秒内就会有 300 个协程卡在连接等待上，最终拖垮本地线程池和数据库。

因此调用任何第三方 HTTP/gRPC 接口时，必须做到三件事：设置严格的**单次请求超时时间**（Context Deadline）、通过信号量限制**最大在途并发**，并在下游连续故障时触发[熔断器（Circuit Breaker）](#read/breaker)快速失败，把待通知任务保留到下一次重试，而不是傻等超时。对于支付回调或扣款确认，如果发生响应超时，绝对不能直接当成失败重新扣款，而必须用原商户单号向渠道主动查单。

## Webhook 签名验证与防重放

第三方支付或物流平台通过 Webhook 主动回调我们的服务端时，攻击者可能截获报文重放或伪造请求。下面的 `VerifySignature` 示例演示了工业界常见的校验规范（如 `t=1700000000, v1=sha256=...` 协议）：

- 显式传入当前时间 `now time.Time` 便于编写确定性的单元测试。
- 正确剥离常见的 `sha256=` 前缀并使用 `hex.DecodeString` 解码成原始字节切片，与 `mac.Sum(nil)` 用 `hmac.Equal` 做**恒定时间比对**，既能消除大小写十六进制差异，又能防止计时攻击（Timing Attack）。
- 时间窗口（例如前后 5 分钟）只能限制旧报文被无限期重放；**时间窗内的重放攻击仍需依靠回调报文里的 `event_id` 写入去重表拦截**。

```go internal/webhook/verify.go
package webhook

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"strconv"
	"strings"
	"time"
)

// VerifySignature 校验 Webhook 签名与时间窗（允许 5 分钟时钟偏差）
func VerifySignature(secret string, now time.Time, timestamp int64, body []byte, sigHeader string) bool {
	diff := now.Unix() - timestamp
	if diff < -300 || diff > 300 {
		return false
	}

	rawHex, _ := strings.CutPrefix(sigHeader, "sha256=")
	gotMAC, err := hex.DecodeString(rawHex)
	if err != nil {
		return false
	}

	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(timestamp, 10) + "."))
	mac.Write(body)
	expectedMAC := mac.Sum(nil)

	// 必须使用 hmac.Equal 进行恒定时间比对，防止计时攻击（Timing Attack）
	return hmac.Equal(expectedMAC, gotMAC)
}
```

读取 HTTP 请求体时，应先用 `http.MaxBytesReader` 限制大小，保留原始字节流直接验签，千万不要先 `json.Unmarshal` 再 `json.Marshal`——字段顺序和空格变化会立刻破坏签名结果。验签通过也只说明请求确实来自平台，入账前仍需核对订单归属、支付金额、币种和当前状态。

## 容易忽略的细节

- 定时任务如果依赖内存里的上一次执行时间，重启后容易漏扫或全表重扫；应将扫描水位或批号持久化在数据库表里。
- 验签失败日志中只记录请求 ID、时间戳偏差和错误原因，绝不要把完整密钥或正确签名打印到日志里。

## 官方参考

- [Go 标准库 · crypto/hmac 恒定时间验证](https://pkg.go.dev/crypto/hmac)
- [Kubernetes · CronJob 官方文档](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/)
