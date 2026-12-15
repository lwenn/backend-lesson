---
id: ck-distinct
title: 精确去重与近似基数
summary: 运营想知道购票人数，财务想知道已出票张数。
extra: true
---

## 先定义去重键

同一用户可有多张票，同一张票也可能被重复投递。uniqExact 保存精确集合，内存随基数增长。近似函数适合允许误差的趋势估计，不适合作为逐单对账依据。

## 动手验证

```sql
SELECT count(),uniqExact(user_id),uniqExact(ticket_id)
FROM values('user_id UInt64, ticket_id UInt64',(1,10),(1,10),(1,11),(2,12));
```

## 独立练习

推算三列结果。若第三张票在下一天退款，应该怎样定义净销量？

## 参考解答

结果为 4、2、3。明确是按出票日回溯修正还是按退款日扣减，并保留原事件与冲正事件的关联。重放同一退款只能扣一次。

## 官方参考

- [clickhouse.com](https://clickhouse.com/docs/sql-reference/aggregate-functions/reference/uniqexact)
