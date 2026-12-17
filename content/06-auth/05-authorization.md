---
id: '4.2'
title: RBAC、ABAC 与资源归属
summary: 设计标准 RBAC 五张表结构、编写 Gin 鉴权中间件，守住防水平越权（IDOR）的安全底线。
---

## RBAC 5 张表 ER 图与建表 SQL

验证完“你是谁”（AuthN）之后，系统必须决定“你能操作什么”（AuthZ）。最主流的模型是 **RBAC（Role-Based Access Control，基于角色的访问控制）**：不直接把权限点硬绑在每个人身上，而是通过“用户 ↔ 角色 ↔ 权限”两层多对多关系解耦管理。

```text 标准 RBAC 五张核心表 ER 关系图
+---------+       +------------+       +---------+       +------------------+       +-------------+
|  users  | 1   N | user_roles | N   1 |  roles  | 1   N | role_permissions | N   1 | permissions |
+---------+<----->+------------+------>+---------+<----->+------------------+------>+-------------+
| id (PK) |       | user_id    |       | id (PK) |       | role_id          |       | id (PK)     |
| email   |       | role_id    |       | code    |       | perm_id          |       | code        |
+---------+       +------------+       +---------+       +------------------+       +-------------+
                                        (ADMIN/STAFF/USER)                        (event:create, order:refund)
```

下面是在 PostgreSQL 中落地的标准 5 表建表脚本（自包含 DDL，可在独立练习库执行）：

```sql RBAC 五张核心表 DDL
CREATE TABLE users (
    id            BIGSERIAL PRIMARY KEY,
    email         VARCHAR(255) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE roles (
    id   BIGSERIAL PRIMARY KEY,
    code VARCHAR(64) UNIQUE NOT NULL, -- 如 'ADMIN', 'USER', 'SUPPORT'
    name VARCHAR(64) NOT NULL
);

CREATE TABLE permissions (
    id   BIGSERIAL PRIMARY KEY,
    code VARCHAR(64) UNIQUE NOT NULL, -- 如 'event:create', 'order:read_any'
    name VARCHAR(64) NOT NULL
);

CREATE TABLE user_roles (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_id BIGINT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, role_id)
);

CREATE TABLE role_permissions (
    role_id       BIGINT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    permission_id BIGINT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
    PRIMARY KEY (role_id, permission_id)
);
```

## RBAC vs ABAC，以及垂直越权 vs 水平越权（IDOR）

光靠角色往往不够精细。比如同样是“客服角色”，能否在非值班时间、跨租户去退掉其他商家的订单？这就需要区分两类模型与两类越权风险：

| 对比维度 | 概念与判断依据 | GoTicket 典型防线 |
| --- | --- | --- |
| **RBAC（基于角色）** | 看“用户属于什么角色/拥有什么权限码” | 普通 `USER` 调 `POST /admin/events` 必须拦截返回 `403`（防**垂直越权**） |
| **ABAC（基于属性）** | 综合“操作者属性 + 目标资源属性 + 环境属性”做策略判断 | 仅当 `order.user_id == currentUserID`（或客服同租户且当班）才允许取消（防**水平越权 IDOR**） |

**防水平越权（IDOR）铁律**：绝对不要信任客户端请求体、URL 路径或 Query 传来的 `user_id`、`tenant_id`！执行任何用户级数据的查询、修改或删除时，必须把认证中间件解析出的可信 `currentUserID` 强制拼进 SQL 的 `WHERE` 条件中。

```go internal/middleware/auth.go
package middleware

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

func RequireRole(allowedRoles ...string) gin.HandlerFunc {
	roleSet := make(map[string]struct{}, len(allowedRoles))
	for _, r := range allowedRoles {
		roleSet[r] = struct{}{}
	}
	return func(c *gin.Context) {
		// 假设前置 JWT/Session 中间件已核验身份并将角色写入 Context
		userRole := c.GetString("current_user_role")
		if _, ok := roleSet[userRole]; !ok {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"code": "FORBIDDEN", "msg": "权限不足"})
			return
		}
		c.Next()
	}
}

// 业务 SQL 防水平越权示例：永远从 Context 取 currentUserID 并强制写入 WHERE
// SELECT id, status FROM orders WHERE id = $1 AND user_id = $2
// DELETE FROM documents WHERE id = $1 AND owner_id = $2
```

注意上述 `RequireRole` 演示的是单角色入口校验；如果一个用户拥有多个角色，应在权限层聚合并检查具体权限码集合，同时明确“角色被回收后旧会话何时生效”的策略。

## 容易忽略的细节与练习

- **严格区分 `401` 与 `403`（以及防探测的 `404`）**：`401 Unauthorized` 代表“未登录或凭据无效/过期”（提示前端跳登录或刷新 Token）；`403 Forbidden` 代表“身份合法但角色权限不足”。而在水平越权场景下，为了防止恶意用户遍历 `order_id` 探测别人的订单是否存在，当 `WHERE id = $1 AND user_id = $2` 返回空行时，对外可以统一返回 `404 Not Found`，同时在内部保留安全审计日志。
- **思考练习**：如果一位用户原本是 `ADMIN`，管理员在后台删掉了 `user_roles` 里的关联记录，但该用户手里还握着 10 分钟后才过期的 JWT，为什么只靠中间件读 `claims.Role` 拦不住他？该如何缩短或消除这个窗口？

## 官方参考

- [OWASP · 访问控制与授权备忘录](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
- [OWASP · 不安全直接对象引用 (IDOR) 防护](https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html)
