---
id: idempotency
title: 幂等键与并发首请求
summary: 同一买家的两个请求同时到达不同实例，二者都没查到旧订单。
---

## 让数据库裁决归属

对用户与请求键设置唯一约束，绑定影响业务的字段摘要。获得执行权的事务扣库存、创建订单并存储结果。其他请求等待或返回处理中，完成后重放相同结果。

假设用户 7 的第一次下单已占走最后一张票，但响应丢了。下一次请求要回答“这一笔是否成功”，不能只回答“现在还有没有票”。因此客户端给同一购买意图分配固定的键，服务端用用户和键确定记录归属，再比较场次、票数等决定业务含义的字段。

## 动手验证

```sql
CREATE TEMP TABLE requests(uid bigint,k text,event_id bigint,PRIMARY KEY(uid,k));
INSERT INTO requests VALUES(7,'r1',42) ON CONFLICT DO NOTHING RETURNING *;
INSERT INTO requests VALUES(7,'r1',43) ON CONFLICT DO NOTHING RETURNING *;
```

两次 INSERT 都在同一连接中执行。第一次插入后会返回一行，第二次遇到冲突时 DO NOTHING 只表示没有创建记录。还要 SELECT 找到原记录，比较 event_id。若场次一致可以恢复原结果，若不同则应报告键冲突。临时表示例只观察唯一约束，下一步才引入并发等待。

## 实验：让两条连接同时争夺执行权

临时表只能在创建它的连接中访问。改用独立练习库里的共享表来验证并发。示例使用 PostgreSQL 默认的 READ COMMITTED。

```sql 初始化一次
CREATE TABLE request_demo(
  uid bigint, k text, event_id bigint NOT NULL,
  order_id bigint, PRIMARY KEY(uid,k)
);
```

```sql 连接 A，暂时不要提交
BEGIN;
INSERT INTO request_demo VALUES (7,'first',42,NULL)
ON CONFLICT (uid,k) DO NOTHING RETURNING *;
UPDATE request_demo SET order_id=101 WHERE uid=7 AND k='first';
```

```sql 连接 B
BEGIN;
INSERT INTO request_demo VALUES (7,'first',42,NULL)
ON CONFLICT (uid,k) DO NOTHING RETURNING *;
```

B 会等 A 的事务结束。切回 A 执行 COMMIT，再回 B 用新的 SELECT 读取 uid=7、k='first' 的记录。B 没有插入新行，却能查到订单 101。B 提交后，换新键并重复整个过程，这次让 A 回滚。B 会获得新行，需要自己完成业务或回滚演练事务。

请求记录、扣减和订单插入若在同一个事务中，失败时一起消失。若提前提交“处理中”，进程崩溃后记录会停留在中间态，必须另设恢复任务。去重保留期要覆盖客户端重试和离线任务补发的最长时间。

## 独立练习

第二条返回空集，是不是可以直接返回第一次的成功响应？为什么应在检查余票前查询已完成的请求？

## 参考解答

第二次场次不同，属于键误用，应明确拒绝。相同请求首次买走最后一张票后再试，必须取回原订单而非售罄。请求表与业务事务分离时还要定义处理中超时后的恢复办法。

## 验收清单

- [ ] 会话 A 提交后，B 找回同一订单。 <!-- id:idempotency-1 -->
- [ ] 换新键让 A 回滚，验证 B 获取执行权并清理事务。 <!-- id:idempotency-2 -->

## 官方参考

- [www.postgresql.org](https://www.postgresql.org/docs/current/sql-insert.html)
