---
id: errors
title: 错误链与业务边界
summary: 缺票、场次不存在和数据库离线都走 error，调用方怎样做出不同决定？
---

## 保留原因再映射

考虑一次下单依次经过处理器、订单服务和库存仓储。仓储知道哪个场次更新失败，订单服务知道正在执行预订，处理器才知道该返回哪个 HTTP 状态。若每一层只拼接字符串，最外层就只能靠匹配文本识别售罄，修改文案也可能改变接口行为。

用 %w 在仓储层补充操作上下文，errors.Is 沿错误链判断稳定的哨兵值，errors.As 提取带字段的错误。服务层把可公开的业务失败与内部故障分开，HTTP 层只暴露稳定错误码和请求号。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"errors"
	"fmt"
)

func main() {
	sold := errors.New("sold out")
	err := fmt.Errorf("reserve event 7: %w", sold)
	fmt.Println(err == sold, errors.Is(err, sold))
	fmt.Println(errors.Is(fmt.Errorf("reserve: %v", sold), sold))
}
```

第一次包装创建新的错误对象，直接比较自然失败。`errors.Is` 能逐层拆开包装，识别里面的 sold。把占位符换成 %v，输出看起来一样，包装关系却丢失了。可把售罄映射为 409，把未知故障记录到内部日志，只向调用者返回稳定的错误码和请求编号。

## 独立练习

把两次独立 errors.New 的消息设成一样。是否应按 err.Error() 文本映射 409？未知错误如何记录？

## 参考解答

输出 false true 和 false。相同文字不能建立错误身份。把售罄映射成明确定义的冲突码，未知异常返回通用服务错误，在最外层记录一次包含上下文的错误链。避免把 SQL 参数写到响应中。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/errors)
