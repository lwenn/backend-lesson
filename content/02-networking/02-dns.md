---
id: dns
title: DNS 与服务地址变更
summary: 拆解域名层级树、递归与迭代解析流程、TTL 缓存陷阱，以及 Go 解析器行为与平滑切流规范。
---

## 为什么域名能找到机器，以及它分几层

上一课我们知道，程序写的是好记的域名 `tickets.example`，而操作系统发起连接必须靠 IP 地址。**DNS（域名系统）**就是互联网的分布式电话簿，它按倒挂的树状层级组织（注意末尾隐藏的根域 `.`）：

```text 域名层级树与常见 DNS 记录类型
                 . (根域 Root)
                 │
        ┌────────┴────────┐
     .example           .com      (顶级域 TLD)
        │
     tickets                      (二级域)
        │
  ┌─────┴─────┐
 api         cdn                  (子域名)

常见记录类型:
  A     ──▶ 将域名映射到 IPv4 地址 (如 198.51.100.8)
  AAAA  ──▶ 将域名映射到 IPv6 地址
  CNAME ──▶ 别名指向另一个域名 (例如 cdn.tickets.example -> xxx.cdnvendor.net，常用于接入 CDN/LB)
  TXT   ──▶ 任意文本记录 (常用于签发 HTTPS 证书时做域名所有权验证)
```

## 递归查询 vs 迭代查询：一次完整解析怎么走

当你的应用第一次查询 `api.tickets.example` 且本地没缓存时，解析过程由“**客户端 → 递归解析器（递归查询）**”和“**递归解析器 → 全球各级 DNS（迭代查询）**”配合完成：

```text DNS 8 步完整解析链路
Go 服务 (向本地解析器发起【递归查询】: 直接给我最终 IP!)
  ├── 1. 先查本机 /etc/hosts 与 OS 本地缓存 ──▶ 命中则立即返回
  └── 2. 未命中，转发给递归 DNS (如内网 DNS / 8.8.8.8)，若其缓存未过期也直接返回
          │ (递归 DNS 缓存也没有，开始逐级【迭代查询】)
          ├── 3. 问根服务器 "."           ──▶ 答: 去问 .example 顶级域服务器
          ├── 4. 问 .example TLD 服务器   ──▶ 答: 去问 tickets.example 权威服务器
          └── 5. 问 tickets.example 权威  ──▶ 答: A 记录 = 198.51.100.8, TTL = 60s
  ◀── 6. 递归 DNS 缓存该答案 60 秒，并把 IP 交还给 Go 服务
```

## 为什么改了 DNS，老服务器还在收流量？

很多同学在云控制台把域名改指向新集群后，发现老集群半小时还有流量，根因通常卡在三处：
1. **TTL 缓存余波**：TTL（Time To Live）是权威服务器允许别人缓存答案的秒数。假设旧记录 `TTL = 300s` 在 `10:00` 被递归解析器缓存；`10:01` 你把记录改成新 IP 并顺手把 TTL 调成 `5s`，**递归解析器手里那份旧答案在 `10:05` 之前依然有效**！正确切流步骤必须是：**提前至少 1 个旧 TTL 周期把 TTL 调低（如 `10s`） → 等旧缓存自然过期 → 再修改目标 IP**。
2. **负缓存（Negative Caching）**：哪怕查一个不存在的域名拿到 `NXDOMAIN`，解析器也会根据域名 SOA 记录里的最小 TTL 缓存一段时间“它不存在”，刚上线新子域名时前几分钟查不到就常是踩了这个坑。
3. **Go 连接池复用与长连接**：即使 DNS 已经更新，只要 `http.Transport` 和老节点还保持着 Keep-Alive 长连接，后续请求根本不会重新触发 DNS 解析；只有新建连接（或旧连接达到 `MaxConnLifetime` / 优雅关闭断开）才会解析到新 IP。

补充一个 Go 工程细节：Go 标准库 `net.Resolver` 在大多数情况下默认使用**纯 Go DNS 解析器**（直接向 `/etc/resolv.conf` 里的服务器发 UDP/TCP 包，不阻塞 OS 线程），只有在特定 NSS 配置或开启 `CGO` 规则时才回退调用系统 C 库 `getaddrinfo`。

## 动手验证

先启动第一节的本地服务（`8080` 端口），用下面的命令分别观察本地主机名解析结果以及 `curl` 精确到毫秒的分阶段耗时（`-w` 末尾用单反斜杠 `\n` 输出换行）：

```sh Linux 终端
getent ahosts localhost
dig +noall +answer +stats tickets.example || true
curl -sS -o /dev/null -w 'DNS=%{time_namelookup}s connected=%{time_connect}s first=%{time_starttransfer}s\n' http://localhost:8080/healthz
```

```sh macOS 终端（macOS 无 getent，使用 dscacheutil 与 dig）
dscacheutil -q host -a name localhost
dig +noall +answer +stats tickets.example || true
curl -sS -o /dev/null -w 'DNS=%{time_namelookup}s connected=%{time_connect}s first=%{time_starttransfer}s\n' http://localhost:8080/healthz
```

解读 `curl` 输出的三个时间点（它们都是**从请求发起瞬间开始累计**）：
- `DNS = 0.002s`：域名解析花掉约 `2ms`；
- `connected = 0.005s`：TCP 建连耗时等于 `0.005 - 0.002 = 3ms`；
- `first = 0.025s`：建连后发出 HTTP 请求到收到服务端第一个字节，耗时等于 `0.025 - 0.005 = 20ms`（包含网络传输与 Go 业务处理，不能全算成数据库耗时）。

## 独立练习

1. 在本地把 `localhost` 换成 `127.0.0.1` 再测一次，如果测得 `DNS=0.000s`，能否证明线上新发布的域名记录已经生效？
2. 某场次域名目前 `TTL = 3600s`（1 小时），计划今晚 `22:00` 切到新机房，最晚什么时候应该先把 TTL 改小？切完之后老机房应该立刻关机吗？

## 参考解答

1. 不能。`127.0.0.1` 是 IP 字面量，不触发任何 DNS 查询；即便用域名测出 0ms，也只代表本地命中了旧缓存。线上切换灰度时必须记录新建连接的真实解析 IP、对端地址和连接存活时长。
2. 最晚在 `21:00` 之前（提前至少 1 个旧 TTL = 3600 秒）先把 TTL 改成 `30s` 或 `60s`，确保全世界递归缓存里的老 TTL 在 `22:00` 前全量过期。`22:00` 改完目标 IP 后老机房**不能立刻关机**，必须观察访问日志确认滞留缓存和长连接排空后才能摘除下线。

## 官方参考

- [Go · net.Resolver 纯 Go 与 CGO 解析行为](https://pkg.go.dev/net#hdr-Name_Resolution)
- [RFC 1035 · DNS 域名系统核心协议](https://www.rfc-editor.org/rfc/rfc1035)
- [Cloudflare · 什么是 DNS 与 TTL 解析原理](https://www.cloudflare.com/zh-cn/learning/dns/what-is-dns/)
