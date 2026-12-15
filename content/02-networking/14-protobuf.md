---
id: protobuf
title: Protobuf 字段编号与兼容演进
summary: 把订单金额字段改名以后，旧版 Worker 还能读到值吗？
---

## 二进制按编号解码

线上的标签由字段号与 wire type 组成。字段改名保留编号通常保留二进制兼容，JSON 名称却可能变化。删除字段后保留编号和名称，避免旧消息按新含义解释。

## 动手验证

```proto
syntax = "proto3";
message Order {
  int64 id = 1;
  reserved 2;
  reserved "amount";
  optional int64 price_cents = 3;
}
```

## 独立练习

旧客户端发送字段 2，新客户端读取 3。零元票和旧消息未带票价怎样区分？

## 参考解答

显式 optional 保留是否出现的信息。先发布能读取两种格式的消费者，在过渡版本保留旧字段定义；生产者双写，完成历史回放后才删除并 reserved。直接改号会被当成新字段。

## 官方参考

- [protobuf.dev](https://protobuf.dev/programming-guides/proto3/)
