---
id: '5.2'
title: 定时任务与外部依赖
summary: 解决多实例 Cron 重复执行问题，掌握外部 API 调用的超时控制、熔断降级（Circuit Breaker）与 Webhook 验签防重放。
---

## 分布式定时任务防重与熔断降级

服务部署 3 个实例时，如果在进程内写 Cron，同一任务会被重复执行 3 次。解法：轻量级使用 **Redis 分布式锁抢占执行权**；中大型系统直接采用 **K8s CronJob** 或专用调度中心（如 Asynq / Temporal）。

调用外部第三方 API（支付、短信、大模型）时，必须假定其随时会慢或挂：强制设置 **Timeout**，并引入**熔断器（Circuit Breaker，如 `sony/gobreaker`）**——当失败率超过阈值时自动跳闸（Open 状态），直接快速失败返回降级结果，保护自身线程池不被拖垮，待冷却期后再放行少量探测请求（Half-Open）。

## Webhook 签名验证与防重放攻击

不同平台签名协议各异。下面的自定义示例约定对十进制秒级时间戳、英文句点与原始请求体拼接后的字节签名。时间窗内仍可能重复送达，需对已签名消息中的事件 ID 持久去重。

```go internal/webhook/verify.go
package webhook

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"strconv"
	"time"
)

// VerifySignature 校验 Webhook 签名与时间窗（允许 5 分钟时钟偏差）
func VerifySignature(secret string, timestamp int64, body []byte, sigHeader string) bool {
	now := time.Now().Unix()
	if timestamp < now-300 || timestamp > now+300 {
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(timestamp, 10) + "."))
	mac.Write(body)
	expected := hex.EncodeToString(mac.Sum(nil))
	// 必须使用 hmac.Equal 进行恒定时间比对，防止计时攻击（Timing Attack）
	return hmac.Equal([]byte(expected), []byte(sigHeader))
}
```

## 容易忽略的细节

- 比对加密签名时严禁使用 `==`，必须使用 `hmac.Equal` 或 `subtle.ConstantTimeCompare` 防止计时侧信道攻击。
