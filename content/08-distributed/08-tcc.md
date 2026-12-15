---
id: tcc
title: TCC 与库存预留
summary: 买家有五分钟支付，不能持有数据库事务五分钟。
---

## 把预留变成显式状态

Try 在短事务中冻结库存，Confirm 把预留转成已售，Cancel 释放冻结量。每个操作按同一预留号记录状态，重复调用返回原结果。

## 动手验证

```text
初始 available=10 held=0 sold=0
Try(2)     → 8,2,0
Confirm(2) → 8,0,2
Cancel 路径应从 Try 后分叉，不得再次释放已确认库存
```

## 写出迁移表再实现接口

表中的每一步都在本地短事务内完成。预留表以 reservation_id 为主键，同时保存用户、场次、数量和过期时间。重复预留号但参数不同的请求一律拒绝。

| 当前状态 | 收到指令 | 提交后状态 | 库存动作 |
| --- | --- | --- | --- |
| 无记录 | Try 且余量足够 | HELD | 可售减 n，冻结加 n |
| HELD | 同号 Try | HELD | 无 |
| HELD | Confirm | SOLD | 冻结减 n，已售加 n |
| HELD | Cancel | CANCELLED | 冻结减 n，可售加 n |
| SOLD | 重复 Confirm | SOLD | 无 |
| SOLD | Cancel | SOLD | 记录冲突，按退款规则另行处理 |

确认和取消同时到达时，两个事务都以 HELD 为更新条件，只有成功更新一行的事务可以改库存。失败一方重新读取终态。若先改库存、后发现预留状态已变，要回滚整笔事务。模拟超时扫描与支付成功回调同时运行，核实同一预留最终只走一条路径。

## 独立练习

网络乱序导致 Cancel 先到、Try 后到。若 Cancel 查不到记录就返回成功，会留下什么问题？

## 参考解答

晚到的 Try 可能重新冻结资源。保存已取消的占位记录，拒绝相同预留号再次 Try。每次迁移验证 available+held+sold 等于总量，超时扫描与支付回调也走相同条件迁移。

## 官方参考

- [sre.google](https://sre.google/sre-book/table-of-contents/)
