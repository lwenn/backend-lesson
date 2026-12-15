---
id: framing
title: 字节流、短读与消息边界
summary: 两张票连续写入同一连接，接收者怎样知道第一条记录在哪里结束？
---

## 协议要提供边界

TCP 保证有序字节流，Read 可能只取到半个头，也可能包含多个消息。用固定宽度长度头，先检查上限，再精确读取正文。帧中途 EOF 与正常结束是两种结果。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。

```go main.go
package main

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"io"
)

func main() {
	r := bytes.NewReader([]byte{0, 3, 65, 66, 67, 0, 4, 88})
	for r.Len() > 0 {
		var n uint16
		if err := binary.Read(r, binary.BigEndian, &n); err != nil {
			panic(err)
		}
		if n > 1024 {
			panic("oversize")
		}
		buf := make([]byte, n)
		k, err := io.ReadFull(r, buf)
		fmt.Printf("%q %v\n", buf[:k], err)
	}
}
```

## 实验：改变边界条件

把第二帧的长度改成 1，观察读取 X 后是否有剩余字节。然后换成 0, 4, 88, 89, 90, 87，检查完整帧。最后只保留头部 0, 4，不提供任何正文。注意 io.ReadFull 在还没读到任何字节时返回 EOF，读到部分数据后才会返回 ErrUnexpectedEOF。即使得到 EOF，在已经成功读取非零长度头的前提下也应报告截断。

## 独立练习

第二帧声明 4 字节，实际只有 X。能否按一条短消息处理？如果对端永远不发剩余部分呢？

## 参考解答

首帧为 ABC，第二帧出现 unexpected EOF。丢弃不完整帧并关闭失去同步的连接。对仍保持打开的连接设置读截止时间，长度上限控制内存，截止时间控制等待。

## 验收清单

- [ ] 保留完整帧、截断帧和只有长度头三次输出。 <!-- id:framing-1 -->
- [ ] 把声明长度改成 1025，验证在分配正文前被拒绝。 <!-- id:framing-2 -->

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/io#ReadFull)
