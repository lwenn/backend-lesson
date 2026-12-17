---
id: validation
title: 请求校验与业务规则
summary: 参数类型和范围都合法，为什么创建订单依然可能失败？分清入口格式校验与状态依赖型业务校验。
---

## 三道防线分工与 validator 常用标签

输入到达服务端后，千万不要把所有判断一股脑塞进一个函数里，而是应该按**是否依赖外部状态**拆成三道职责清晰的防线：

| 防线层级 | 校验内容 | 典型示例 | 失败返回状态码 |
| --- | --- | --- | --- |
| 1. 入口单字段格式校验 | 类型、必填、长度、数值范围、枚举值 | `event_id > 0`、`status` 在白名单内 | `400 Bad Request` |
| 2. 跨字段 / 请求级逻辑校验 | 多字段之间约束（不查库即可判断） | `end_time` 必须晚于 `start_time` | `400` 或 `422` |
| 3. 共享状态与业务规则校验 | 依赖数据库实时快照的规则 | 场次是否开售、余票够不够、一人限购 2 张 | `409 Conflict` 等业务错误 |

**铁律：第 3 道防线绝对不能在入口 `SELECT` 查一次有票就当万事大吉**——高并发下，你查完到准备写单的几毫秒内，最后一张票可能已经被别人抢走，必须由数据库写事务原子条件更新来兜底。

前两道防线在 Gin 中主要由内置的 `go-playground/validator` 通过 `binding:"..."` 标签完成。下表列出日常开发最常用的校验标签：

| 标签写法 | 作用对象与校验规则 | 常见陷阱 |
| --- | --- | --- |
| `required` | 非零值必填（字符串非空、数字非 `0`） | **若允许传合法值 `0`（如免费票价），字段类型必须用 `*int` 搭配 `required`** |
| `omitempty` | 字段为零值/未传时跳过后续规则，否则继续校验 | 适合可选字段，如 `binding:"omitempty,min=2,max=32"` |
| `gt=0` / `gte=1,lte=100` | 数值大小边界（大于 / 大于等于 / 小于等于） | `gt` 对切片校验的是“元素个数”，不是元素本身的值 |
| `min=4,max=64` | 字符串检查字符数；切片检查元素个数 | 中文字符按 Unicode 字符数计，若需限制字节数应另行判断 |
| `oneof=pending paid cancelled` | 枚举白名单（空格分隔多个允许值） | 区分大小写，需和前端及 OpenAPI 契约保持一致 |
| `dive` | **穿透校验切片或 Map 里的每个元素** | 写 `binding:"required,min=1,dive,gt=0"` 才能确保每个座位 ID 都 `> 0` |
| `gtfield=StartTime` | 跨字段比较，要求当前字段大于另一字段 | 字段名填的是 Go 结构体字段名，而非 JSON tag 名 |

## 批量提取所有字段错误并映射 JSON 键名

很多新手在校验失败时只取 `ve[0]` 返回第一个错误，或者直接把 Go 大驼峰字段名（如 `IdempotencyKey`）吐给前端，导致用户改完一个报错提交后才看到第二个错，并且前端表单也不知道该标红哪个输入框。

更友好的做法是：在初始化 Gin 的校验引擎时注册 `RegisterTagNameFunc`，让 `fe.Field()` 直接返回 `json` 标签名（如 `idempotency_key`），然后在失败时遍历整个 `validator.ValidationErrors` 切片，**一次性收集所有字段的错误数组**返回给调用方。

## 动手验证

复用已安装 Gin 的目录，将下面代码保存为 `main.go` 运行（`go run main.go`）。本例演示了 `dive` 切片元素校验、JSON 字段名映射与批量提取全部校验错误：

```go main.go
package main

import (
	"errors"
	"net/http"
	"reflect"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/gin-gonic/gin/binding"
	"github.com/go-playground/validator/v10"
)

type CreateOrderInput struct {
	EventID        int64   `json:"event_id" binding:"required,gt=0"`
	IdempotencyKey string  `json:"idempotency_key" binding:"required,min=4,max=64"`
	SeatIDs        []int64 `json:"seat_ids" binding:"required,min=1,max=4,dive,gt=0"`
}

func main() {
	if v, ok := binding.Validator.Engine().(*validator.Validate); ok {
		v.RegisterTagNameFunc(func(fld reflect.StructField) string {
			name := strings.SplitN(fld.Tag.Get("json"), ",", 2)[0]
			if name == "-" || name == "" {
				return fld.Name
			}
			return name
		})
	}

	r := gin.New()
	r.POST("/orders", func(c *gin.Context) {
		var in CreateOrderInput
		if err := c.ShouldBindJSON(&in); err != nil {
			var ve validator.ValidationErrors
			if errors.As(err, &ve) {
				details := make([]gin.H, 0, len(ve))
				for _, fe := range ve {
					details = append(details, gin.H{"field": fe.Field(), "rule": fe.Tag(), "param": fe.Param()})
				}
				c.JSON(http.StatusBadRequest, gin.H{"code": "INVALID_INPUT", "errors": details})
				return
			}
			c.JSON(http.StatusBadRequest, gin.H{"code": "BAD_JSON", "message": "请求体格式错误"})
			return
		}
		c.JSON(http.StatusAccepted, gin.H{"code": "VALIDATED", "event_id": in.EventID, "seats": in.SeatIDs})
	})
	_ = r.Run("127.0.0.1:8080")
}
```

用 `curl` 提交 `{"event_id":0,"idempotency_key":"k1","seat_ids":[10,-2]}`，响应体里的 `errors` 数组会一次性把 `event_id`（`required`）、`idempotency_key`（`min=4`）和 `seat_ids[1]`（`gt=0`）三个问题全部指出来。

## 独立练习

准备四组请求样本：① 缺少 `event_id`；② `seat_ids` 为 `[10, 0]`；③ 输入全合法但场次已售罄；④ 输入全合法且余票为 1。哪几组能通过 Handler 的 `ShouldBindJSON` 到达服务层？为什么 `seat_ids` 里只错了第二个元素依然会被挡在 Handler 层？

## 参考解答

只有第 ③、④ 组能到达服务层。① 触发 `required` 被拦；② 虽然切片长度满足 `min=1`，但 `dive` 会穿透校验每一个元素，`0` 违反了 `gt=0`，同样在 Handler 层直接返回 `400`；③ 会进入服务层并最终由数据库条件更新返回 `409` 售罄错误；至于“一人限购几张”“是否允许重复下单”等依赖共享状态的约束，也属于服务层与数据层职责。

## 官方参考

- [Gin · 请求校验与 Binding Tag 文档](https://gin-gonic.com/en/docs/examples/binding-and-validation/)
- [Go Playground · validator 验证器文档](https://pkg.go.dev/github.com/go-playground/validator/v10)
