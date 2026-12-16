---
id: design-seat
title: 从无座库存扩展到选座
summary: 同一张座位图被两人打开，怎样保证两人不会同时获得同一座位？
---

## 将资源从数量改成唯一座位

为场次与座位建立唯一行，状态含可售、预留与已售，保存持有人和预留期限。多座连购要求在同一事务中按稳定顺序领取，任意一个失败便整体回滚。

假设买家同时选择 A3 和 A4，系统只检查场次还有两张余票并不足以保证这两个座位都可用。应先去掉请求里重复的座号，再按场次和座号的固定顺序尝试预留。若只更新一行，就回滚整个组合，避免买家在未同意拆分时只拿到其中一个座位。

## 动手验证

```sql
CREATE TEMP TABLE seats(event_id int,seat text,holder int,PRIMARY KEY(event_id,seat));
INSERT INTO seats VALUES(1,'A3',NULL);
UPDATE seats SET holder=7 WHERE event_id=1 AND seat='A3' AND holder IS NULL RETURNING *;
UPDATE seats SET holder=8 WHERE event_id=1 AND seat='A3' AND holder IS NULL RETURNING *;
```

演示用 holder 为空代表未被占用。第一次更新完成后，主键仍然相同，但行已经不满足第二次更新的条件。核对 RETURNING 和最终的 holder。完成下方扩展后，释放操作也要检查具体预留编号，避免把后来买家的座位释放掉。

## 实验：识别释放后重新预留的同一座位

接着上面的会话执行。为第一次预留分配编号 101，模拟超时释放，然后同一用户又创建编号 102 的新预留。此处省略支付流程，只检查预留身份。

```sql
ALTER TABLE seats ADD COLUMN reservation bigint;
ALTER TABLE seats ADD COLUMN sold boolean NOT NULL DEFAULT false;
UPDATE seats SET reservation=101 WHERE seat='A3' AND event_id=1;
UPDATE seats SET holder=NULL, reservation=NULL
WHERE event_id=1 AND seat='A3' AND reservation=101 AND NOT sold;
UPDATE seats SET holder=7, reservation=102
WHERE event_id=1 AND seat='A3' AND holder IS NULL AND NOT sold;
UPDATE seats SET sold=true
WHERE event_id=1 AND seat='A3' AND holder=7 AND reservation=101 AND NOT sold
RETURNING *;
SELECT holder,reservation,sold FROM seats WHERE event_id=1 AND seat='A3';
```

最后一次 UPDATE 模拟旧回调，影响行数应为 0。核对查询仍为 7、102、false。要实现五分钟失效，还需要有效期列、统一时钟与超时回收规则。

## 独立练习

检查第二个 UPDATE 的行数。增加五分钟预留后，旧买家的迟到支付为什么还需要预留版本？

## 参考解答

第二次为零。座位释放后可能又被同一用户预留，单看 holder 会把旧支付误用于新预留。支付回调要绑定唯一预留号、金额和当前状态，失败走退款核对流程。

## 验收清单

- [ ] 模拟两名买家领取同一座位，记录每次的更新行数。 <!-- id:design-seat-1 -->
- [ ] 补充预留编号，验证旧订单不能占用新的预留。 <!-- id:design-seat-2 -->

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/sql-update.html)
