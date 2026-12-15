---
id: validation
title: 请求校验与业务规则
summary: 数量合法，为什么创建订单仍然可能失败？
---

## 检查发生的时间不同

输入校验检查类型、范围与必填项，跨字段规则检查开始时间早于结束时间，余票是否充足需要在数据库写入时再判断。进入处理器时的一次查询不能代替原子条件更新。

## 动手验证

```go
type OrderInput struct {
    EventID int64 `json:"event_id" binding:"required,gt=0"`
    Qty int `json:"qty" binding:"min=1,max=4"`
}
```

## 独立练习

给出四个测试，分别覆盖缺失场次、数量为零、数量等于四、输入合法但库存为零。哪组请求能到达服务层？

## 参考解答

后两组通过结构校验。库存为零由业务层返回售罄，四张票能否买到还取决于本场规则。当前主线每单一张，多票版本还要迁移订单数量字段并修改库存守恒公式。

## 官方参考

- [gin-gonic.com](https://gin-gonic.com/en/docs/)
