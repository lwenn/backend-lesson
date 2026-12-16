---
id: '5.2'
title: 定时任务与外部依赖
summary: 解决多实例 Cron 重复执行问题，掌握外部 API 调用的超时控制、熔断降级（Circuit Breaker）与 Webhook 验签防重放。
---

## 为什么同一批订单会被扫描三次

假设在每个 API 进程中都启动一个整点运行的定时器。部署三个副本后，三个定时器各自看本机时钟，没有一个知道其他副本已经开始处理。可以单独用 Kubernetes CronJob 触发任务，也可以用带租期的锁协调执行者。二者都可能遇到任务超时或重复调度。

为每小时一次的过期订单扫描生成逻辑批次号，例如日期加整点。调度器重复触发时，多个实例可以争抢同一条带唯一键的批记录。即便只有一个实例领取成功，也可能在完成前中断。记录处理游标并让每笔关单可重复执行，才能从上次进度继续。

## 怎样处理外部服务超时

假设每秒要发送 100 条通知，每次调用平均只需 50 毫秒，通常约有 5 次调用同时进行。若短信服务变慢，每次都等到 3 秒才超时，持续一段时间就可能有约 300 次调用在等待。设置单次截止时间后，还要限制同时等待的数量，避免其他业务拿不到连接。

连续失败时，可以让熔断器暂时拒绝新调用，把待发送记录保留到下次重试。冷却结束后放行少量请求，确认恢复再重新开放。支付接口有额外要求。若对方已扣款但响应超时，应先用原交易号查单，不能把超时当作支付失败重新扣款。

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

验证签名时保留平台发送的原始字节，先限制可读取的大小，再验证时间和签名，最后才解析业务字段。若先解析再编码，字段顺序和空白可能改变。验签成功只确认消息来自持有约定密钥的一方，入账前还要核对订单、金额、币种和处理状态。

## 容易忽略的细节

示例要求发送方给出小写十六进制签名，接收方也把结果编码成相同的文本格式，再用 `hmac.Equal` 比较，避免比较用时随相同前缀的长度变化。验签失败时先核对协议约定的编码和时间戳单位，不要在日志里记录密钥或完整签名。
