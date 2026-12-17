---
id: errors
title: 错误链与业务边界
summary: 缺票、场次不存在和数据库离线都返回 error，调用方如何既保留底层上下文又能准确区分错误类别？
---

## 保留原因再映射

考虑一次下单依次经过 HTTP 处理函数、订单逻辑和库存操作：最底层知道“哪张表或哪个场次失败”，中间层知道“正在执行下单”，最外层则需要决定“给买家返回 HTTP 409 冲突还是 500 系统错误”。

如果每层只用字符串拼接 `fmt.Errorf("...: %v", err)`，原始错误的身份就丢失了，外层只能靠脆弱的字符串匹配来猜测原因。Go 提供了 `%w` 包装机制形成错误链，再配合两个穿透函数识别错误：

```text 错误链与穿透判断
外层: fmt.Errorf("create order: %w", err)
          │
          ▼ (Unwrap)
中层: fmt.Errorf("reserve event 7: %w", err)
          │
          ▼ (Unwrap)
底层: ErrSoldOut (哨兵错误)  或  &StockError{EventID: 7, Left: 0} (带字段自定义错误)

- errors.Is(err, ErrSoldOut)  ──▶ 沿整条链比对哨兵错误值
- errors.As(err, &stockErr)   ──▶ 沿整条链提取自定义错误结构体的字段
```

切记边界原则：**对调用方返回稳定的业务错误码（如售罄 409）和请求编号；把带完整错误链和 SQL/内部参数的细节只留在服务端内部日志中**，绝不把内部堆栈或 SQL 细节直接暴露给外部用户。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。下面的程序同时演示了 `%w` vs `%v` 的差异，以及 `errors.Is` 与 `errors.As` 的完整用法：

```go main.go
package main

import (
	"errors"
	"fmt"
)

var ErrSoldOut = errors.New("sold out")

// StockError 携带业务上下文的自定义错误类型
type StockError struct {
	EventID int
	Left    int
}

func (e *StockError) Error() string {
	return fmt.Sprintf("event %d has only %d left", e.EventID, e.Left)
}

func reserve(eventID int) error {
	if eventID == 7 {
		// 同时包装哨兵错误或自定义错误，便于上层按需提取
		return fmt.Errorf("reserve %w: %w", ErrSoldOut, &StockError{EventID: eventID, Left: 0})
	}
	return nil
}

func main() {
	err := fmt.Errorf("create order: %w", reserve(7))

	// 1. 直接 == 比较会失败，errors.Is 能穿透多层 %w
	fmt.Println("direct ==:", err == ErrSoldOut)
	fmt.Println("errors.Is:", errors.Is(err, ErrSoldOut))

	// 2. errors.As 提取结构化字段
	var se *StockError
	if errors.As(err, &se) {
		fmt.Printf("errors.As: event=%d left=%d\n", se.EventID, se.Left)
	}

	// 3. 若误用 %v 替代 %w，错误链会在该层断裂
	broken := fmt.Errorf("create order: %v", ErrSoldOut)
	fmt.Println("%v breaks Is:", errors.Is(broken, ErrSoldOut))
}
```

运行后前两行输出 `false` 和 `true`，`errors.As` 能精确读出 `event=7 left=0`，而用 `%v` 包装后 `errors.Is` 返回 `false`。注意 `fmt.Errorf` 从 Go 1.20 起支持在一个格式串里使用多个 `%w`。

## 独立练习

如果两个包各自调用 `errors.New("sold out")` 定义了错误文案完全一样的变量，外层该用 `err.Error() == "sold out"` 来映射 HTTP 409 吗？遇到未预期的数据库超时错误时，应该如何响应给客户端和记录日志？

## 参考解答

不能用文本比较来映射状态码。相同文案的两次 `errors.New` 是两个独立对象，改文案就会导致接口状态码静默变化；应导出唯一哨兵错误（或自定义错误类型）并用 `errors.Is`/`errors.As` 判断。未知异常应在外层日志中记录完整错误链和请求 ID，只给客户端返回通用的 `500` 错误码和请求 ID，避免泄露内部实现或 SQL 参数。

## 官方参考

- [Go · errors 标准库文档](https://pkg.go.dev/errors)
- [Go · Working with Errors in Go 1.13](https://go.dev/blog/go1.13-errors)
