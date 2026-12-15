---
id: race-detector
title: 数据竞争与逻辑竞态
summary: 两个请求都买到最后一张票，race 检测一定会报告吗？
---

## 检测对象是内存访问

运行时检测已执行路径上没有恰当同步的冲突访问。即使每次读写都受锁保护，读取与扣减之间的业务判断仍可能过期。跨进程状态更不在单个检测器视野内。

## 动手验证

```sh
go test -race -count=20 ./...
go test -shuffle=on -count=10 ./...
```

## 独立练习

用两个 Channel 暂停两位买家，让它们都读取完最后一张票再开始写回。怎样构造不依赖睡眠的失败测试？

## 参考解答

两个读取者各发送 ready，协调者等两次 ready 再关闭 start 通道；写入各自使用锁。若只断言余量非负可能漏掉重复成功，应同时断言成功订单数和库存守恒。

## 官方参考

- [go.dev](https://go.dev/doc/articles/race_detector)
