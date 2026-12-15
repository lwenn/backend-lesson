---
id: logging
title: 请求关联与结构化日志
summary: 一次下单产生十行日志，怎样按操作重建时间顺序？
---

## 保留三种身份

request_id 区分一次请求，order_id 连接订单生命周期，trace_id 串联跨进程跨度。用结构化字段保存耗时和结果，按路由模板聚合。未经处理的令牌、完整用户资料和支付内容不得写入日志。

## 动手验证

```go
logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
reqlog := logger.With("request_id", "r7", "route", "POST /orders")
reqlog.Info("reserved", "order_id", 42, "elapsed_ms", 18)
```

## 独立练习

客户连续重试三次，只产生一条订单。应该能查到几个请求号和几个订单号？如何判断是否走了幂等回放？

## 参考解答

三次尝试应有三个请求号，同一订单号。增加 replayed 布尔字段和提交结果，在成功写入与命中旧结果两个分支分别记录。避免把订单号作为监控标签。

## 官方参考

- [pkg.go.dev](https://pkg.go.dev/log/slog)
