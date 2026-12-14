---
id: '4.2'
title: RBAC、ABAC 与资源归属
summary: 设计标准 RBAC 五张表结构、编写 Gin 鉴权中间件，守住防水平越权（IDOR）的安全底线。
---

## RBAC 数据库建模与 IDOR 防护

标准 **RBAC（基于角色的访问控制）** 由 5 张表构成：`users`、`roles`、`permissions`、`user_roles`、`role_permissions`。对于多租户或协作系统，还需结合 **ABAC（基于资源属性）** 校验资源归属。

**防水平越权（IDOR）铁律**：永远不要信任客户端传来的 `user_id` 或 `tenant_id`。执行任何查询、修改、删除时，必须从鉴权中间件解析出的 `currentUserID` 强制拼入 SQL 的 `WHERE` 条件。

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
		// 假设前置 JWT 中间件已验签并将 role 写入 Context
		userRole := c.GetString("current_user_role")
		if _, ok := roleSet[userRole]; !ok {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"code": "FORBIDDEN", "msg": "权限不足"})
			return
		}
		c.Next()
	}
}

// 业务 SQL 防越权示例：必须同时匹配资源 ID 与当前登录用户 ID
// DELETE FROM documents WHERE id = $1 AND owner_id = $2
```

## 容易忽略的细节

- 区分 `401 Unauthorized`（未登录或 Token 过期）与 `403 Forbidden`（已登录但无权限），避免状态码混用。

## 官方参考

- [OWASP · 口令存储](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [OWASP · 授权](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
