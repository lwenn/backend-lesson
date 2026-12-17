---
id: protobuf
title: Protobuf 字段编号与兼容演进
summary: 相比 JSON 的键名冗余与反射开销，Protobuf 如何在二进制线上仅靠 Tag + Varint/ZigZag 编码实现极致体积与向前/向后兼容。
---

## 为什么 Protobuf 比 JSON 更快更省带宽

用 JSON 传输 `{"user_id":10086,"price_cents":150}` 时，每个包都要重复把 `"user_id"`、`"price_cents"` 这些键名作为字符串发送，而且数字 `10086` 要占 5 个 ASCII 字节，解析时还要靠反射和字符扫描。

**Protobuf（Protocol Buffers）**采用强类型预编译代码 + 二进制编码：**网络上绝不发送字段名**，每个非零字段只传一个紧凑的「数字标签 Tag + 二进制值」。看懂底层只需三步：

1. **Tag 标签公式**：`Tag = (field_number << 3) | wire_type`（高几位存字段编号，最低 3 位存线类型告诉解码器“后面值占几个字节怎么读”）。

| Wire Type 值 | 含义 | 常见 `.proto` 类型 | 未知字段怎么跳过 |
| --- | --- | --- | --- |
| `0` | Varint（变长整数） | `int32`, `int64`, `uint64`, `bool`, `enum`, `sint32` | 一直读到最高位为 `0` 的字节为止 |
| `1` | 64-bit（固定 8 字节） | `fixed64`, `double` | 固定跳过 8 字节 |
| `2` | Length-delimited（长度前缀） | `string`, `bytes`, 嵌套 `message`, packed `repeated` | 先读 Varint 长度 `L`，再跳过 `L` 字节 |
| `5` | 32-bit（固定 4 字节） | `fixed32`, `float` | 固定跳过 4 字节 |

2. **Varint 变长整数与 ZigZag 负数编码**：小整数只占 1~2 字节（每字节用最高位 `MSB=1` 表示后面还有字节，低 7 位放数据且小端序排列）；而对于可能为负数的字段，普通 `int32` 存 `-1` 会变成 10 字节补码，应使用 **`sint32`/`sint64`**，它先通过 ZigZag 映射把 `-1→1, 1→2, -2→3`，让绝对值小的负数也只需 1 字节！

```text 手算编码示例: int64 price_cents = 1 (值 = 150)
1. Tag = (1 << 3) | 0 = 8 (十六进制 0x08)
2. 150 二进制 = 1001_0110 ──▶ 拆成两个 7 位块: [低7位 0010110] [高7位 0000001]
3. 加续传位并小端排列:
   字节1 (有后续, MSB=1): 1_0010110 = 0x96
   字节2 (末尾字节, MSB=0): 0_0000001 = 0x01
最终线上只需 3 字节: [ 0x08  0x96  0x01 ]  (对比 JSON `"price_cents":150` 要 18 字节!)
```

## 线上兼容演进的 6 条铁律

只要旧解码器遇到不认识的编号，就能按 Tag 里的 `wire_type` 知道占多少字节并安全跳过。由此得出生产兼容铁律：
- **改字段名不影响二进制兼容**（但影响 ProtoJSON 输出，非必要不改）；
- **绝不更改已有字段的编号或跨不兼容 Wire Type 改类型**（如 `string` 改成 `int64`）；
- **删除字段必须用 `reserved` 永久封存编号和名字**，防止新人误把旧编号 2 分给新字段引发金额差百倍；
- **区分“未传”与“显式传 0”**：`proto3` 标量默认不区分 0 和未传，需要三态时显式声明 `optional`（生成 `*int64` 指针）或使用 `google.protobuf.Int64Value`；
- 互斥字段用 `oneof` 节省空间并保证语义唯一；列表用 `repeated`，键值对用 `map<K, V>`；
- 升级顺序永远是**先发布能兼容新旧格式的读者（消费者），再升级写者（生产者）**。

## 动手验证

下面的 `.proto` 演示了标准版本演进与 `optional` / `reserved` 写法。如果本地安装了 `protoc`，可以通过 `echo 'price_cents: 150' | protoc --encode=Order order.proto | od -tx1` 直接印出 `08 96 01` 验证上面的手算结果：

```protobuf order.proto
syntax = "proto3";

message Order {
  int64 id = 1;
  reserved 2;           // 旧版以“元”为单位的字段已废弃，永久封存编号 2
  reserved "amount";
  optional int64 price_cents = 3; // 用 optional 区分“未填价格”与“0 元免费票”
  sint32 delta_stock = 4;         // 库存变化量可能为负，用 sint32 优化编码体积
}
```

## 独立练习

1. 如果字段编号是 `2`、类型是 `string`（`wire_type = 2`），请手算它的 Tag 整数和十六进制是多少？
2. 旧客户端还在发送旧字段 `2`（单位：元），新服务端改读 `optional int64 price_cents = 3`（单位：分）。如何平滑升级保证既不错算金额、又能区分 `0 元票` 和 `旧消息未带新字段`？

## 参考解答

1. `Tag = (2 << 3) | 2 = 16 | 2 = 18`，即十六进制 `0x12`。
2. 过渡期在服务端同时保留字段 2 和字段 3 的定义：优先检查 `price_cents != nil`（有则直接用，就算为 `*0` 也明确知道是 0 元免费票）；若 `price_cents == nil` 再回退读取旧字段 2 并乘以 `100` 换算成分。等全网旧客户端和历史消息队列彻底升级排空后，再将编号 2 删掉并写进 `reserved 2;`。

## 官方参考

- [Protobuf · 二进制线格式编码原理](https://protobuf.dev/programming-guides/encoding/)
- [Protobuf · Proto3 语言指南与兼容规则](https://protobuf.dev/programming-guides/proto3/)
