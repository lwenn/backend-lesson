---
id: debugging
title: Delve 断点与请求现场
summary: 接口返回库存不足，如何确认是输入解析出错还是读取了错误场次？
---

## 逐层比较同一个请求

在本地启动带调试信息的程序，分别在参数绑定、Service 入口、Repository 返回后暂停。记录事件 ID、数量、错误类型和调用栈，避免导出敏感请求对象。

## 动手验证

```sh
# 在仓库 examples/booking 目录执行
dlv test . -- -test.run TestAPI
# 进入交互终端后依次执行
# break main.(*Store).Reserve
# continue
# args
# stack
# next
```

## 独立练习

为何在断点处停留后再观察超时行为容易得出错误结论？如何避免依赖具体源码行号？

## 参考解答

暂停期间外部服务的计时器仍在运转，原有调度也被改变。先用 list 定位可执行行或按函数名设置断点。复现超时优先采用可控时钟与请求轨迹。

## 官方参考

- [github.com](https://github.com/go-delve/delve)
