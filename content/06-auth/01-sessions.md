---
id: '4.1'
title: 会话、JWT 与 OAuth 2.0
summary: 深入对比 Session 与 JWT、生产级双 Token 轮换与主动撤销机制，以及 OAuth2 / OIDC 服务端完整流程。
---

## 先分清认证、授权与会话

做任何登录和权限设计前，先把三个极易混为一谈的概念拆开：

- **认证（Authentication，AuthN）**：回答“你是谁？”（例如核验邮箱和密码后确认请求属于用户 `7`）。
- **授权（Authorization，AuthZ）**：回答“你能干什么？”（例如用户 `7` 能否取消订单 `42`，或者能否调用管理员新建场次接口）。
- **会话（Session）**：在一段时间窗口内延续认证结果，让用户不必每次点详情页都重新输入账号密码。

## Session vs JWT 六维度深度对比

维护会话状态主要有两条技术路线：**有状态 Session** 与 **自包含签名 JWT（JSON Web Token）**。初学者常听人说“JWT 无状态所以更先进”，但在真实工程选型中，两者各有明确短板，必须对照六大维度权衡：

| 对比维度 | 有状态 Session（Redis + HttpOnly Cookie） | 无状态 JWT（`Authorization: Bearer ...`） |
| --- | --- | --- |
| **1. 主动撤销与踢人能力** | **极强**：删掉 Redis 里的 `sid` 记录，全端毫秒级失效 | **很弱**：本地验签不查库，在 `exp` 到期前无法单独踢掉某枚令牌 |
| **2. 服务端内存/存储开销** | 需按在线用户数在 Redis 存放会话表（百万在线约几百 MB） | 零会话存储（但若为了踢人引入黑名单，存储又回来了） |
| **3. 跨域与多端适配** | 浏览器同源 Cookie 自动携带；移动端或跨不同根域名需额外适配 | 原生放进 HTTP `Authorization` 头，天然适配微服务、App 与跨域 API |
| **4. 载荷体积与带宽成本** | 仅传一个 32 字节随机 `sid`，每次请求网络开销极小 | 含 Header + Payload + 签名，通常 `300 ~ 1000` 字节随每次请求发送 |
| **5. 校验性能特征** | 每次请求需 **1 次 Redis 网络 RTT**（内网通常 `< 0.5ms`） | 本地纯 CPU 密码学验签（`RS256` 耗 CPU 略高，但省去网络 RTT） |
| **6. “无状态”的真伪** | 明确有状态，读写路径清晰可控 | **伪无状态陷阱**：一旦产品要求“改密踢旧端、封号立刻生效”，仍须查 Redis 状态版本号 |

## JWT 三段结构编码与解码拆解

JWT 由三段 **Base64URL** 字符串用英文句号 `.` 拼接而成：`Header.Payload.Signature`。下面把一段真实 JWT 的编码与解码过程拆开来看：

```text JWT 三段编码生成与解码透视
1. Header JSON  ──▶ {"alg":"HS256","typ":"JWT","kid":"v1"}
   Base64URL    ──▶ eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCIsImtpZCI6InYxIn0

2. Payload JSON ──▶ {"sub":"7","role":"USER","iss":"goticket","exp":1780000000}
   Base64URL    ──▶ eyJzdWIiOiI3Iiwicm9sZSI6IlVTRVIiLCJpc3MiOiJnb3RpY2tldCIsImV4cCI6MTc4MDAwMDAwMH0

3. Signature    ──▶ HMACSHA256(base64url(Header) + "." + base64url(Payload), secret)
   拼接最终令牌  ──▶ eyJhbGci...In0.eyJzdWIi...DAwfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c
```

用任何终端命令把第二段复制进 Base64 解码器就能直接还原出明文 JSON：

```sh 本地终端直接解码 JWT Payload（无需任何密钥！）
echo 'eyJzdWIiOiI3Iiwicm9sZSI6IlVTRVIiLCJpc3MiOiJnb3RpY2tldCIsImV4cCI6MTc4MDAwMDAwMH0' | base64 -d
```

> [!WARNING]
> **JWT 签名只防篡改，绝不防偷看！** Payload 只是公开可逆的 Base64URL 编码而不是加密，因此**严禁往 JWT 里放密码、身份证号、手机号或内部敏感密钥**。任何人拿到令牌都能直接明文读出里面所有字段。

## 双 Token 轮换（Refresh Token Rotation）与端侧存放边界

为了兼顾“高频业务接口少查库”与“能主动撤销踢下线”，现代移动端与前后端分离应用广泛采用**双 Token 机制**：

```text 双 Token 轮换与防重放盗用检测流程图
1. 登录成功: 签发短期 Access Token (JWT, 如 15 分钟) + 长期高熵随机 Refresh Token (RT1, 7天)
             服务端仅存储 SHA256(RT1) 摘要、所属 session_family_id 与状态 (active)

2. 日常请求: 客户端带 Access Token ──▶ API 本地验签通过直接放行 (高性能)

3. 令牌续期: AT 过期，客户端用 RT1 请求 POST /auth/refresh
             ├── RT1 状态为 active ──▶ 标记 RT1=used，签发新 AT + 新 RT2 (每次续期必换新 RT!)
             └── 发现 RT1 状态已是 used (已被消费过又被重放!)
                 ──▶ 判定 RT 发生泄露或被盗! 立即吊销整个 session_family_id 下的所有 RT，强制重新登录!

4. 主动登出: 服务端将对应 session_family_id 吊销 (若需 15 分钟内立刻踢掉旧 AT，需配合会话版本号或黑名单)
```

**为什么必须做 Refresh Token Rotation（每次刷新都作废旧 RT 换发新 RT）？** 如果一个 `RT1` 可以反复用 7 天，黑客偷走它后就能静默续期一周而毫无察觉；实行轮换并检测重放后，只要正主和黑客中有一方先用掉了 `RT1`，另一方拿着已作废的 `RT1` 再次刷新时，系统立刻感知冲突并全族吊销，把损失压到最低。

同时要管好端侧存放位置：在浏览器 Web 应用中，**绝不要把长期 Refresh Token 丢进 `localStorage`**（一旦遭遇 XSS 攻击会被脚本直接偷走），应当放进带 `HttpOnly; Secure; SameSite=Lax; Path=/auth/refresh` 属性的 Cookie 中，而短期 Access Token 仅留在浏览器 JS 内存变量中（刷新页面后静默调用 `/auth/refresh` 重拿）。

## OAuth 2.0 与 OIDC 在体系中的定位

当你的系统需要支持“使用 GitHub / Google / 企业微信一键登录”，或者开放给第三方应用代用户操作资源时，就从内部会话迈入了开放授权协议：

- **OAuth 2.0** 解决的是**受限授权委托**（Delegated Authorization）：用户不用把账号密码交给第三方，而是由授权服务器颁发限定权限范围（`scope`）的 `Access Token`。
- **OIDC（OpenID Connect）** 建立在 OAuth 2.0 之上，额外引入了标准化身份凭证 **`ID Token`**（JWT 格式）和 `/userinfo` 端点，补齐了“第三方应用如何可信确认当前登录者是谁”的**身份认证**拼图。完整的多方防劫持交互（Authorization Code + PKCE）将在[授权码交换课](#read/oauth-flow)用时序图详细拆解。

## 容易忽略的细节与练习

- **验签不等于校验策略**：服务端验证 JWT 时，除了确认签名合法，还必须限定允许的 `alg` 算法白名单、校验 `iss`（签发者）、`aud`（目标受众）与 `exp`（过期时间）。详细防护清单见[JWT 验证策略课](#read/token-policy)。
- **思考练习**：用户点击“退出登录”后服务端立刻删掉了 Redis 里的 Refresh Token，为什么已经签发的 Access Token 在剩下 10 分钟里依然可能访问接口？如果产品要求“管理员封号后 1 秒内全端生效”，应该怎么补救？

## 参考解答

- 因为 Access Token 是自包含 JWT，未到期前本地验签依然能通过；删除 Refresh Token 只是阻止了 10 分钟后的续期。若要求封号或改密后 **1 秒内立即生效**，必须在认证中间件里引入轻量服务端状态核对：例如给每个用户维护一个 `token_version`（或黑名单 `jti`）缓存在 Redis，每次改密/封号时把 `token_version` 加 1，中间件将 JWT 里的版本与 Redis 当前版本比对（或对敏感操作如改密、下单、退款强制查一次 Redis 会话态）。

## 官方参考

- [JWT · RFC 8725 安全最佳实践](https://www.rfc-editor.org/rfc/rfc8725)
- [OAuth 2.0 · RFC 9700 安全最佳实践](https://www.rfc-editor.org/rfc/rfc9700)
