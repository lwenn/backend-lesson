---
id: framing
title: 字节流、短读与消息边界
summary: 搞懂 TCP 为什么会拆包与粘包，对比四种工程分帧方案，并用大端序长度前缀与 io.ReadFull 写一个严谨的帧读取器。
---

## 为什么 TCP 传输需要自己定义消息边界

很多刚写网络编程的同学有个错觉：“我发送端调用一次 `conn.Write(msgA)` 再调用一次 `conn.Write(msgB)`，接收端调用两次 `conn.Read()` 就能刚好收到 `msgA` 和 `msgB`。”

**完全不是这样。** TCP 是“无边界的字节流”，就像一条水流：发送端依次倒进两杯水（`ABC` 和 `XYZ`），底层为了提高网卡利用率可能受 **MSS 分片限制**、**Nagle 算法合并小包**或内核缓冲区状态影响，把它们切开或拼在一起送达。接收端三次 `Read` 读到 `A`、`BCXY`、`Z` 是百分之百合法的！

因此，凡跑在 TCP 之上的应用协议都必须自己约定**消息边界（Framing）**，常见有 4 种方案：

| 分帧方案 | 原理 | 代表协议 | 优点与局限 |
| --- | --- | --- | --- |
| 固定长度 | 每条消息固定 64 字节，不足补零 | 早期金融定长报文 | 解析极简，但变长消息极其浪费带宽 |
| 特殊分隔符 | 遇到 `\n` 或 `\r\n` 算一条结束 | Redis RESP、SSE（`\n\n`） | 人类可读，但正文出现分隔符时必须转义 |
| 内容长度头 + 分块 | 头部写明 `Content-Length` 或 `chunked` | HTTP/1.1 | 兼顾文本可读与二进制正文 |
| 二进制长度前缀 | 先发 2/4 字节整数表示正文长度 `n`，再发 `n` 字节 | gRPC/HTTP2、自定义 RPC | **解析最快、无需扫描转义正文，最适合二进制传输** |

使用长度前缀时记住两条防线：① 统一约定**大端序（BigEndian，高位字节在前）**避免不同 CPU 大小端读错；② 读取长度头后**必须立刻校验最大值上限**，否则恶意发来 `0xFFFF`（或 `4GB`）会瞬间把服务端 `make([]byte, n)` 内存打爆！

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。注意示例中 `65, 66, 67` 是字符 `'A','B','C'` 的 ASCII 码，`88` 是 `'X'` 的 ASCII 码：

```go main.go
package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
)

const maxFrameBytes = 1024

func readFrame(r io.Reader) ([]byte, error) {
	var length uint16
	// 1. 按大端序读取 2 字节长度头（例如 0x00 0x03 解出 3）
	if err := binary.Read(r, binary.BigEndian, &length); err != nil {
		return nil, err
	}
	// 2. 在分配正文内存前先做长度上限防线
	if length > maxFrameBytes {
		return nil, fmt.Errorf("frame oversize: %d > %d", length, maxFrameBytes)
	}
	// 3. 用 io.ReadFull 循环读取直到读满 length 字节，避免普通 Read 短读
	buf := make([]byte, length)
	if _, err := io.ReadFull(r, buf); err != nil {
		return nil, fmt.Errorf("incomplete frame body: %w", err)
	}
	return buf, nil
}

func main() {
	// 第 1 帧: 长度头 [0, 3] + 正文 "ABC" (65,66,67)
	// 第 2 帧: 长度头 [0, 4] + 实际只有 1 字节 'X' (88) —— 模拟断流截断
	stream := []byte{0, 3, 65, 66, 67, 0, 4, 88}
	r := bytes.NewReader(stream)

	for {
		payload, err := readFrame(r)
		if errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
			break // 注意：只有读取长度头一开始就碰到 EOF 才算正常结束
		}
		if err != nil {
			fmt.Println("frame error:", err)
			break
		}
		fmt.Printf("frame: %q\n", payload)
	}
}
```

运行后第 1 帧正确输出 `"ABC"`，第 2 帧打印 `incomplete frame body: unexpected EOF`。特别留意注释里的边界区别：`io.ReadFull` 如果一个字节都没读到就到末尾，会返回 `io.EOF`；读了一半断掉则返回 `io.ErrUnexpectedEOF`。因为我们是在**已经读完非零长度头之后**再去读正文，哪怕正文返回 `io.EOF` 也说明报文被截断了，所以必须在 `readFrame` 内包装成错误，绝不能当成正常流结束吞掉。

## 实验：改变边界条件

在 `main.go` 中依次修改 `stream` 并运行观察结果：
1. **完整两帧**：把第 2 帧改为 `0, 4, 88, 89, 90, 87`（对应 `"XYZW"`），验证两帧都顺利解出后干净退出。
2. **只有长度头无正文**：把第 2 帧改成仅保留 `0, 4`，验证虽然 `io.ReadFull` 底层遇到 `io.EOF`，但外层依然能识别这是“声明了 4 字节却缺正文”的截断错误。
3. **恶意超大帧**：把第 1 帧长度头改成 `0x04, 0x01`（`4*256 + 1 = 1025`），验证程序在 `make([]byte, length)` 分配之前就被 `maxFrameBytes` 拦截拒绝。

## 独立练习

如果第 2 帧在长度头声明了 `4` 字节，实际只收到 `X`，随后对端一直保持连接不发剩下 `3` 字节也不关闭连接，服务端该怎么处理？能把 `X` 当作短消息先交给业务吗？

## 参考解答

绝对不能把 `X` 交给业务——字节数不匹配说明消息不完整且整条流的帧边界已经失步，必须立刻丢弃残帧并关闭这条连接。同时必须在网络套接字上配合读截止时间（`SetReadDeadline`）：**长度上限防内存打爆，读超时防慢连接永久占住线程与描述符**。

## 验收清单

- [ ] 保留完整帧、截断帧和只有长度头三次输出。 <!-- id:framing-1 -->
- [ ] 把声明长度改成 1025，验证在分配正文前被拒绝。 <!-- id:framing-2 -->

## 官方参考

- [Go · io.ReadFull 完整读取文档](https://pkg.go.dev/io#ReadFull)
- [Go · encoding/binary 字节序文档](https://pkg.go.dev/encoding/binary)
