---
id: pagination
title: 游标分页与稳定排序
summary: 买家在订单列表翻下一页时，为什么第二页经常重复出现第一页最后一条记录？从 API 契约解决漂移问题。
---

## 为什么偏移分页（Offset）会重复或漏数据

传统的 `page=2&page_size=2`（底层对应 `OFFSET 2 LIMIT 2`）依赖结果集在那一刻的绝对行号。只要有新订单插入，整张列表就会往后“平移”：

```text Offset 分页漂移 vs Cursor 游标定位
初始订单列表（按新到旧）: [ 9, 8, 7, 6, 5 ]
1. 买家拉第 1 页 (limit=2) ──▶ 拿到 [ 9, 8 ]

此时系统又新进一笔订单 10，列表变成: [ 10, 9, 8, 7, 6, 5 ]
  ├── 若用 Offset 翻第 2 页 (跳过前 2 条): 跳过 10, 9 ──▶ 拿到 [ 8, 7 ]  (8 重复了！)
  └── 若用 Cursor 翻第 2 页 (从 8 之后继续): 定位到 8 ──▶ 拿到 [ 7, 6 ] (不重不漏！)
```

因此现代列表 API 应设计**游标分页（Cursor Pagination）**契约：
- 请求参数：`?cursor=<opaque_token>&limit=20`（首屏不传 `cursor`）；
- 排序键必须**全局唯一且不可变**（常用 `(created_at, id)` 联合游标，因为同一毫秒内可能有多笔订单，必须靠唯一 `id` 打破平局）；
- 响应体返回：`items`、`next_cursor` 和 `has_more`；服务端每次多查 1 条（查 `limit + 1` 条），只有存在第 `limit + 1` 条时才设 `has_more = true`，但**游标依然用第 `limit` 条生成**。

这里先讲透 Web API 协议层的游标编解码契约；下一模块（数据库）我们再展开如何在 PostgreSQL 中写二元组 SQL 并建立匹配索引。

## 动手验证

保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）。下面演示在服务端把 `(CreatedAt, ID)` 编码成不透明的 Base64URL 字符串发给前端，翻页时再安全解码并校验字段：

```go main.go
package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"time"
)

type OrderCursor struct {
	CreatedAt time.Time `json:"t"`
	ID        int64     `json:"id"`
}

func EncodeCursor(c OrderCursor) string {
	b, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(b)
}

func DecodeCursor(token string) (OrderCursor, error) {
	b, err := base64.RawURLEncoding.DecodeString(token)
	if err != nil {
		return OrderCursor{}, fmt.Errorf("invalid cursor encoding: %w", err)
	}
	var c OrderCursor
	if err := json.Unmarshal(b, &c); err != nil || c.ID <= 0 {
		return OrderCursor{}, fmt.Errorf("invalid cursor payload")
	}
	return c, nil
}

func main() {
	token := EncodeCursor(OrderCursor{CreatedAt: time.Now().UTC(), ID: 8})
	fmt.Println("next_cursor:", token)
	decoded, err := DecodeCursor(token)
	fmt.Printf("decoded id=%d err=%v\n", decoded.ID, err)
}
```

把游标做成 Base64URL 不透明令牌的好处是：前端只需原样回传，不依赖内部字段名；将来后端调整内部排序字段时，前端代码完全不用改。

## 独立练习

一页展示 `20` 条订单，后端实际向仓储请求了 `21` 条且全部返回了。生成 `next_cursor` 时应该用第 `20` 条还是第 `21` 条？如果只用 `created_at` 当游标、不带 `id` 会怎样？

## 参考解答

第 `21` 条只用来判断 `has_more = true` 且**不返回给前端**，`next_cursor` 必须使用实际返回的最后一条（即第 `20` 条）生成；如果用第 `21` 条生成，下一页从 `< 第21条` 开始，第 `21` 条本身就会被漏掉。如果只用 `created_at` 而不带 `id`，同一时间戳写入的多笔订单要么重复出现、要么在严格小于条件中被跳过。

## 官方参考

- [PostgreSQL · LIMIT 与游标分页基础概念](https://www.postgresql.org/docs/current/queries-limit.html)
- [Go · encoding/base64 URL 安全编码文档](https://pkg.go.dev/encoding/base64)
