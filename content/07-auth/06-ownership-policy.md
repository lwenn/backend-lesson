---
id: ownership-policy
title: 资源归属与最小权限查询
summary: 用户能查询自己的订单，不代表能读取同一场次下其他人的订单。
---

## 将授权纳入查询条件与缓存防越权

很多水平越权（IDOR）漏洞并不是开发人员忘了写权限检查，而是**把鉴权逻辑散落在了不同业务调用方里**：比如列表接口记得按 `user_id` 过滤，但后来新加的“导出详情”或“WebSocket 推送”直接按 `order_id` 查整行返回，就漏了归属校验。

把防越权边界直接下沉到 Repository 层是更安全的工程约束：普通用户查单方法签名强制要求同时接收 `(ctx, userID, orderID)` 并写死进 SQL `WHERE`，管理端查询则单独拆出带权限校验与审计的独立方法。

同时要格外警惕**接入 Redis 缓存后的路径绕过漏洞**！如果缓存只按订单号建键，命中缓存后直接返回 JSON 就会立刻泄漏他人订单：

```text 缓存命中路径防越权校验示意
错误做法: GET order:{orderID} ──命中缓存──▶ 直接返回订单 JSON! (用户 8 查到了用户 7 的缓存订单!)
正确做法: GET order:{orderID} ──命中缓存──▶ 反序列化后校验 cachedOrder.UserID == currentUserID
            ├── 匹配   ──▶ 返回 200 OK
            └── 不匹配 ──▶ 拦截拒绝 (按约定返回 404 隐藏资源存在性，并记安全告警日志!)
```

## 动手验证

下面两条 SQL 把归属条件与状态前提直接写入同一个语句，从数据库层面堵住越权读取与越权取消：

```sql 最小权限查询与归属条件更新
SELECT id, status
FROM orders
WHERE id = $1 AND user_id = $2;

UPDATE orders
SET status = 'CANCELLED', updated_at = NOW()
WHERE id = $1 AND user_id = $2 AND status = 'PENDING'
RETURNING id;
```

第一个占位符取请求的订单号，第二个必须来自已通过认证中间件验证的身份。更新返回空集时，可能是订单不存在、归属别人、或者状态已不是 `PENDING`；对外统一按策略隐藏他人订单是否存在，对内则在可确认的权限范围内再决定是否允许返回状态错误。

## 实验：覆盖正常与拒绝路径

接续[本地订单实验](#read/handler-test)。先用用户 7 建立订单 1，再在另一个终端执行以下请求。注意下面 `X-Demo-User` 仅用于本地模拟已经过中间件解析出的可信身份，真实生产服务绝不能从客户端请求头直接读取用户 ID：

```sh 本地交叉验证无身份、他人、本人三条路径
url=http://127.0.0.1:8080/api/v1/orders/1
curl -i "$url"
curl -i -H 'X-Demo-User: 8' "$url"
curl -i -H 'X-Demo-User: 7' "$url"
```

预期结果：未提供身份返回 `401`，用户 8 与查询不存在的订单号统一返回 `404`（不泄露订单 1 是否存在），用户 7 返回 `200`。接入缓存后按 `7 -> 8 -> 7` 顺序再跑一遍，专门核实热缓存命中时用户 8 依然被拦截。注意上方取消 SQL 只演示了权限条件，完整取消事务还必须在同一事务内把对应余票加回 `events` 表并写入审计记录。

## 独立练习

用两个本地测试用户设计正反向测试矩阵时，为什么只测通“订单列表只能看到自己的订单”远远不够？

## 参考解答

列表与详情、取消、导出、消息通知往往走不同的代码分支甚至不同的数据源（例如详情走了 Redis 缓存、导出走了异步任务）。测试用例必须逐一覆盖：本人查询、他人查询、本人尝试取消已出票订单、无会话访问以及批量导出接口；并且每次被拒绝后，都要检查数据库业务状态与出票/通知事件表均未产生任何副作用。

## 验收清单

- [ ] 记录本人、他人和无身份查询的三个结果。 <!-- id:ownership-policy-1 -->
- [ ] 确认他人响应不包含订单号或场次。 <!-- id:ownership-policy-2 -->

## 官方参考

- [OWASP · 访问控制与授权备忘录](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
- [OWASP · 不安全直接对象引用 (IDOR) 防护](https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html)
