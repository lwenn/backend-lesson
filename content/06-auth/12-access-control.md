---
id: '4.4'
title: 实现登录与订单权限校验
isMilestone: true
milestoneBadge: 实战 M4
summary: 为 GoTicket 补齐生产级安全防线：Argon2id/bcrypt 密码哈希、双 Token 认证与登出踢人、RBAC 权限隔离与 IDOR 防水平越权。
---

## 准备与目标

1. **注册与登录**：实现 `POST /api/v1/auth/register` 与 `login`，密码使用 `bcrypt/Argon2id` 哈希；登录签发短效 Access Token（15 分钟）+ 长效 Refresh Token（7 天存 Redis）。
2. 刷新时轮换凭据，登出时吊销 Refresh Token。单独测试未过期 Access Token 的行为。
3. **RBAC 管理员接口**：新增 `POST /api/v1/admin/events`（创建场次），仅 `ADMIN` 可调用，普通用户返回 `403 Forbidden`。
4. 从已验证的令牌提取当前用户，限定查单和 `POST /api/v1/orders/:id/cancel` 的订单归属。取消与恢复库存应在同一事务内。

先把登录服务、身份校验和资源归属分成三个可独立验证的步骤。登录服务建立一条设备会话。校验中间件只向后传递验证通过的用户信息。下单和取消再按身份执行具体的业务规则。测试时分开验证未登录、已登录但角色不足、角色允许但订单不属于本人的情况。

## 核心代码：JWT 验签中间件与防越权取消订单

令牌签发端与校验端都使用 goticket 作为 iss、goticket-api 作为 aud。密钥应为独立的高熵随机值。示例只演示访问令牌验证，刷新轮换另行实现。

```go internal/middleware/jwt_rbac.go
package middleware

import (
	"net/http"
	"strings"
	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
)

type Claims struct {
	UserID int64  `json:"uid"`
	Role   string `json:"role"`
	jwt.RegisteredClaims
}

func JWTAuth(secret []byte) gin.HandlerFunc {
	return func(c *gin.Context) {
		auth := c.GetHeader("Authorization")
		if !strings.HasPrefix(auth, "Bearer ") {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"code": "UNAUTHORIZED"})
			return
		}
		claims := &Claims{}
		token, err := jwt.ParseWithClaims(strings.TrimPrefix(auth, "Bearer "), claims, func(t *jwt.Token) (any, error) {
			if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
				return nil, jwt.ErrSignatureInvalid
			}
			return secret, nil
		}, jwt.WithValidMethods([]string{"HS256"}), jwt.WithExpirationRequired(),
			jwt.WithIssuer("goticket"), jwt.WithAudience("goticket-api"))
		if err != nil || !token.Valid || claims.UserID <= 0 {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"code": "INVALID_TOKEN"})
			return
		}
		c.Set("current_user_id", claims.UserID)
		c.Set("current_user_role", claims.Role)
		c.Next()
	}
}

// Repository 层防越权取消订单 SQL：
// UPDATE orders SET status = 'CANCELLED', updated_at = NOW()
// WHERE id = $1 AND user_id = $2 AND status = 'PENDING';
```

若用户连续点击两次取消，第一次应在同一事务内把 PENDING 改成 CANCELLED 并恢复一张库存。第二次的条件更新没有匹配行，因此不能再加一次库存。给两次调用各记一个请求号，核对最终余票和记录的业务事件数。权限校验通过仍不等于本次状态变更真的发生。

## 实验：用两个测试账号验证订单归属

1. 注册普通用户 A 与用户 B，用户 A 下单生成 `order_id=1`。
2. 使用用户 B 的 JWT 尝试查看或取消 `order_id=1`，确认被拦截且订单状态未被篡改。
3. 使用普通用户 A 的 JWT 调用管理员创建场次接口，确认返回 `403 Forbidden`。

记录实际创建的订单号，上面的 1 只作示例。每次拒绝后，用用户 A 的身份重新查询该订单，并通过数据库核对余量和发件箱。这样可以识别响应虽然返回错误、数据却已经改变的实现缺陷。

## 验收清单

- [ ] 数据库仅保存密码哈希与所需参数，日志无密码和令牌。 <!-- id:c4_4_1 -->
- [ ] 双 Token 轮换跑通，调用 logout 后旧 Refresh Token 立即失效 <!-- id:c4_4_2 -->
- [ ] 普通用户调管理员创建场次接口返回 403；用户 B 无法查看或取消用户 A 的订单 <!-- id:c4_4_3 -->

## 官方参考

- [JWT · RFC 8725](https://www.rfc-editor.org/rfc/rfc8725)
- [OAuth · RFC 9700](https://www.rfc-editor.org/rfc/rfc9700)
