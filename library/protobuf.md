---
name: Protobuf
category: 微服务与治理
level: 必修
summary: 用稳定字段号编码消息并生成读写代码。
repo: https://github.com/protocolbuffers/protobuf-go
docs: https://pkg.go.dev/google.golang.org/protobuf/proto
related:
- protobuf
- grpc
---

## 在 GoTicket 中的职责

将事件 schema 与主服务独立管理。使用 protoc 和 protoc-gen-go 生成类型，未知字段按兼容策略处理。删除字段时保留编号，数值字段明确单位。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get google.golang.org/protobuf/proto
go doc google.golang.org/protobuf/proto
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/wrapperspb"
)

func main() {
	b, e := proto.Marshal(wrapperspb.Int64(42))
	if e != nil {
		panic(e)
	}
	var out wrapperspb.Int64Value
	if e = proto.Unmarshal(b, &out); e != nil {
		panic(e)
	}
	fmt.Printf("%x %d\n", b, out.Value)
}
```

输出 `082a 42`。第一个字节 08 的高位表示字段号 1，低三位为 0，代表使用可变长度整数编码。第二个字节 2a 就是十进制 42。把值改成 128 会看到 `088001`，数值增大后需要两个字节，字段标记仍然保持不变。

## 选型与排错

不要用普通序列化结果作为跨语言稳定哈希，比较业务语义时使用规范化字段或 proto.Equal。
