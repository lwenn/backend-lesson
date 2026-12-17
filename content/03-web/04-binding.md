---
id: binding
title: 绑定 JSON 与字段存在性
summary: 先掌握 struct tag 与 ShouldBindJSON，再解决局部更新（PATCH）时“省略字段、明确传 0、传 null”三种语义怎么区分。
---

## JSON struct tag 常用选项与 ShouldBindJSON

在 Go 里把 HTTP 请求体里的 JSON 映射成结构体，主要靠结构体字段上的 `json:"..."` 标签（struct tag）。牢记：**必须显式写小写蛇形或团队约定的标签名**，否则导出字段 `Stock` 默认按 `"Stock"` 序列化输出，前后端字段名会立刻对不上。

| Struct Tag 写法 | 序列化 / 反序列化效果 | 工程注意事项 |
| --- | --- | --- |
| `json:"stock"` | 按 `"stock"` 键名双向映射 | 即使 `Stock == 0` 也会正常输出 `"stock":0` |
| `json:"stock,omitempty"` | 输出时若为零值（`0`/`""`/`false`/`nil`）则省略 | **不要给需要展示 0 的余票/余额字段加 `omitempty`** |
| `json:"-"` | 彻底忽略该字段，永不读取也不输出 | 必用于 `PasswordHash` 等敏感字段防意外泄露 |
| `json:"id,string"` | 把整数编码/解码为 JSON 字符串 `"123"` | 防止超过 `2^53 - 1` 的 64 位雪花 ID 在前端 JS 丢精度 |

在 Gin 里接收 JSON 时，务必使用 **`c.ShouldBindJSON(&req)`** 而不是 **`c.BindJSON(&req)`**。从源码行为看：`BindJSON` 内部调用 `MustBindWith`，一旦解析或校验失败，框架会直接执行 `c.AbortWithError(400, err)` 并往响应流强行写死 `Content-Type: text/plain`；而 `ShouldBindJSON` 调用 `ShouldBindWith`，**只返回 `error` 不动响应流**，把返回统一 JSON 错误信封的主动权完整留给你。

此外，为了防止恶意客户端发送 1GB 超大 JSON 把服务内存直接打爆（OOM），绑定前必须用 **`http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20)`**（例如限制请求体上限 1MB）包住请求体，并根据返回的错误类型精准区分状态码：

```go 限长保护与精细化 JSON 解析错误分流
c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20)
if err := c.ShouldBindJSON(&req); err != nil {
    var maxErr *http.MaxBytesError
    var typeErr *json.UnmarshalTypeError
    switch {
    case errors.As(err, &maxErr):
        c.JSON(http.StatusRequestEntityTooLarge, gin.H{"code": "BODY_TOO_LARGE"}) // 413
    case errors.Is(err, io.EOF):
        c.JSON(http.StatusBadRequest, gin.H{"code": "EMPTY_BODY"}) // 空请求体 400
    case errors.As(err, &typeErr):
        c.JSON(http.StatusBadRequest, gin.H{"code": "BAD_TYPE", "field": typeErr.Field})
    default:
        c.JSON(http.StatusBadRequest, gin.H{"code": "INVALID_JSON"})
    }
    return
}
```

## 零值丢失信息：PATCH 三态语义与 Optional 解法

假设场次当前余票是 `20`，后台提供一个局部修改接口（PATCH），客户端有三种完全不同的意图：
- `{}`（只改标题、没传 `stock`）：应**保留 `20`**；
- `{"stock": 0}`（明确设为 `0`）：应把余票**改成 `0`（售罄）**；
- `{"stock": null}`：明确规定报错拒绝，或执行清空逻辑。

用普通 `int` 接收时，`{}` 和 `{"stock": 0}` 都会变成 `0`；改用指针 `*int` 可以区分 `{}`（`nil`）和 `{"stock": 0}`（指向 `0`），但 **`{}` 和 `{"stock": null}` 对 `*int` 来说依然都是 `nil`**！要彻底区分这三种状态，最干净的做法是封装一个通用泛型三态结构 `Optional[T]`，利用 `encoding/json` 的调用规律：**只有键真实出现在 JSON 里时，`UnmarshalJSON` 方法才会被调用**。

| 请求 JSON 样本 | 普通 `int` | 指针 `*int` | 自定义 `Optional[int]`（`Set` + `Value`） |
| --- | --- | --- | --- |
| `{}`（未传字段） | `0`（混淆） | `nil`（与 null 混淆） | `Set: false, Value: nil` |
| `{"stock": 0}` | `0` | 非 `nil`，`*p == 0` | `Set: true, Value: &0` |
| `{"stock": null}` | `0`（静默忽略） | `nil`（与未传混淆） | `Set: true, Value: nil` |

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。下面的代码完整演示了 `Optional[T]` 三态解析、`DisallowUnknownFields()`（拒绝契约之外的多余字段）与尾部垃圾数据校验：

```go main.go
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
)

type Optional[T any] struct {
	Set   bool
	Value *T
}

func (o *Optional[T]) UnmarshalJSON(data []byte) error {
	o.Set = true // 只要走进这个方法，说明 JSON 里明确出现了该字段
	if bytes.Equal(bytes.TrimSpace(data), []byte("null")) {
		o.Value = nil
		return nil
	}
	var v T
	if err := json.Unmarshal(data, &v); err != nil {
		return err
	}
	o.Value = &v
	return nil
}

type StockPatch struct {
	Stock Optional[int] `json:"stock"`
}

func main() {
	for _, raw := range []string{`{}`, `{"stock":0}`, `{"stock":null}`, `{"stock":5,"extra":1}`} {
		var patch StockPatch
		dec := json.NewDecoder(bytes.NewBufferString(raw))
		dec.DisallowUnknownFields() // 拒绝契约之外的未知字段
		err := dec.Decode(&patch)
		fmt.Printf("input=%-24s err=%v set=%v val=%v\n", raw, err, patch.Stock.Set, patch.Stock.Value != nil)
	}
}
```

运行后会看到前三个输入分别给出 `(set=false, val=false)`、`(set=true, val=true)`、`(set=true, val=false)`，三种语义一目了然；第四个因为多传了未知字段 `extra` 而被 `DisallowUnknownFields` 明确拒绝。切记：**每个请求都必须声明全新的局部变量来绑定**，绝不复用全局变量或上一轮的旧结构体。

## 独立练习

如果一个请求体开头合法，但在 JSON 对象后面还拼接了多余字符（如 `{"stock":5}{"stock":9}`），只调用一次 `dec.Decode(&patch)` 能发现吗？在 Gin 里接收请求体前还应当加什么长度防护？

## 参考解答

单次 `dec.Decode` 读完第一个完整 JSON 对象就会返回 `nil`，不会检查后面是否还有多余数据；若需严格校验流末尾，应再调用一次 `dec.Decode(&struct{}{})` 确认必须返回 `io.EOF`（或用限长读取后的完整 `[]byte` 调 `json.Unmarshal`）。在 Gin Handler 读取请求体前，应使用 `http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20)` 限制请求体最大字节数，防止恶意大报文撑爆内存。

## 官方参考

- [Go · encoding/json 标签与解码文档](https://pkg.go.dev/encoding/json)
- [Go · http.MaxBytesReader 限流读取文档](https://pkg.go.dev/net/http#MaxBytesReader)
- [Gin · 模型绑定与 ShouldBind 文档](https://gin-gonic.com/en/docs/examples/binding-and-validation/)
