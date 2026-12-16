---
id: ownership-policy
title: 资源归属与最小权限查询
summary: 用户能查询自己的订单，不代表能读取同一场次下其他人的订单。
---

## 将授权纳入查询条件

处理器只从验证过的身份拿到用户标识。Repository 以资源 ID 和所属用户共同过滤；批量导出、详情、WebSocket 订阅都需要同一边界。缓存命中路径也要执行策略。

若先用订单号把整行读出来，再让不同调用方各自检查权限，很容易在新增导出或通知功能时漏掉一次检查。可以把普通用户查询设计成必须同时传入 userID 和 orderID 的方法，管理查询则单独声明权限、租户范围和审计规则。

## 动手验证

```sql
SELECT id,status FROM orders WHERE id=$1 AND user_id=$2;
UPDATE orders SET status='CANCELLED'
WHERE id=$1 AND user_id=$2 AND status='PENDING' RETURNING id;
```

第一个占位符取订单编号，第二个必须来自已经验证的身份。取消时把归属和状态同时写进 WHERE，检查返回行数。返回空集可能是订单不存在、归属不同或已出票。对外按约定隐藏他人资源，对内只在有权限的范围内判断能否重试。

## 实验：覆盖正常与拒绝路径

接续[本地订单实验](#read/handler-test)。先用用户 7 建立订单 1，再在另一个终端执行。示例的请求头只模拟已经解析出的用户身份，不验证谁在发送请求。真实服务的身份由认证中间件提供。

```sh
url=http://127.0.0.1:8080/api/v1/orders/1
curl -i "$url"
curl -i -H 'X-Demo-User: 8' "$url"
curl -i -H 'X-Demo-User: 7' "$url"
```

未提供身份返回 401，其他用户和不存在的资源统一返回 404，本人返回 200。接入缓存后按 7、8、7 再查一次，专门检查热缓存路径。若只缓存订单号和详情，读取时要重新验证归属。上方取消语句只演示权限条件，完整取消事务还要释放对应库存并记录事件。

## 独立练习

用两个本地测试用户设计正反向用例。为什么只验证订单列表的权限不充分？

## 参考解答

覆盖本人查询、他人查询、本人已出票时取消、无会话和批量接口。列表与详情可能使用不同代码路径，拒绝时还要检查数据库状态和消息表均未改变。按约定统一隐藏资源存在性。

## 验收清单

- [ ] 记录本人、他人和无身份查询的三个结果。 <!-- id:ownership-policy-1 -->
- [ ] 确认他人响应不包含订单号或场次。 <!-- id:ownership-policy-2 -->

## 官方参考

- [cheatsheetseries.owasp.org](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
