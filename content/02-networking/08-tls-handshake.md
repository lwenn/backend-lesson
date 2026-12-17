---
id: tls-handshake
title: TLS 握手与服务身份
summary: 从明文 HTTP 的三大风险入门，讲清对称/非对称加密、CA 证书链、TLS 1.3 1-RTT 握手与 SNI/SAN/ALPN，并在本机跑通验证。
---

## 明文 HTTP 的三大风险与混合加密解法

TCP 通道建好之后，如果直接把 HTTP 请求明文发出去，沿途任意一台路由器或公共 Wi-Fi 都能做到三件事：**窃听**（看到你的密码和 Token）、**篡改**（把下单数量或收款账户改掉）、**冒充**（假装自己是票务官网接收你的请求）。

**TLS（Transport Layer Security，HTTPS 的加密层）**把两种密码学工具组合起来，同时解决这三大风险：
1. **对称加密（如 AES-GCM / ChaCha20）**：加密和解密用同一把密钥，计算极快，用来加密后续海量 HTTP 报文；缺点是“双方怎么安全拿到同一把密钥”。
2. **非对称加密（公钥/私钥）+ ECDHE 密钥交换**：用来解决密钥分发和身份认证。服务端出示带有自己公钥的**数字证书**，并用私钥对握手摘要签名（证明“我确实拥有私钥”）；双方再通过 **ECDHE** 算法在不直接传输密钥的前提下各自算出同一份**临时会话密钥**——哪怕未来服务器私钥泄露，攻击者也解密不了过去录下来的流量，这叫**前向保密（PFS）**。

## CA 数字证书信任链与 SNI / SAN / ALPN

光有服务端发来的公钥还不够——万一黑客自己生成一对公私钥发给你呢？这就需要系统内置的权威**证书颁发机构（CA）**背书：

```text CA 三级信任链与三大核心扩展字段
[操作系统内置根证书 Root CA]  ──签名信任──▶ [中间证书 Intermediate CA]  ──签名信任──▶ [站点证书 tickets.local]
                                                                                         ├── 公钥 + 有效期
                                                                                         └── SAN: DNS:tickets.local

一次 TLS 握手同时解决三个关键扩展问题:
  - SNI  (客户端声明): “我要连 tickets.local” ──▶ 让同一 IP 托管多个站点时选对证书
  - SAN  (证书里写明): 证书允许绑定的域名/IP 列表 ──▶ 客户端核对访问主机名是否在 SAN 内
  - ALPN (双方协商):   “我支持 h2, http/1.1”   ──▶ 握手顺便定好解密后跑 HTTP/2 还是 HTTP/1.1
```

## TLS 1.2 vs TLS 1.3 握手对比

在老的 **TLS 1.2** 中，客户端和服务端需要先商量算法（1 个来回）、再交换密钥参数确认（第 2 个来回），一共要耗费 **2-RTT** 才能开始发 HTTP 请求；现代 **TLS 1.3** 砍掉了冗余算法并让客户端在第一包 `ClientHello` 就主动带上猜好的密钥交换参数，只需 **1-RTT** 就能完成身份校验并开始发送加密 HTTP 数据！

```text TLS 1.3 1-RTT 完整握手时序
客户端                                              服务端 (反向代理)
  │ ── ClientHello ───────────────────────────────▶ │
  │    带 SNI=tickets.local, ALPN=[h2, http/1.1]    │ 1. 按 SNI 选对应证书与中间链
  │    带 KeyShare (客户端临时 ECDHE 公钥参数)        │ 2. 选出 ALPN=h2 并算出会话密钥
  │ ◀─ ServerHello + KeyShare ───────────────────── │ 3. 用私钥签名握手信息发回
  │ ◀─ {Certificate + CertificateVerify + Finished} │
  │    (注: 大括号内信息已用会话密钥加密!)           │
  │ ── Finished + [第一条加密 HTTP 请求!] ─────────▶ │  仅 1 次往返即开始传业务数据!
```

## 动手验证

下面一步步在本机生成包含 `SAN=DNS:tickets.local` 的测试证书、用 Go 起一个真实 HTTPS 服务，再用 `openssl s_client` 验证证书链、主机名和 `ALPN` 协商结果：

```sh 1. 生成自签名本地测试证书 cert.pem 与私钥 key.pem
openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout key.pem -out cert.pem -days 1 \
  -subj "/CN=tickets.local" \
  -addext "subjectAltName=DNS:tickets.local"
```

```go 2. 保存为 tls_server.go 并执行 go run tls_server.go
package main

import (
	"fmt"
	"log"
	"net/http"
)

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, "tls ok via %s\n", r.Proto)
	})
	log.Fatal(http.ListenAndServeTLS("127.0.0.1:8443", "cert.pem", "key.pem", mux))
}
```

```sh 3. 另开终端用 openssl 检验 TLS 1.3 协商、主机名和 ALPN
openssl s_client -connect 127.0.0.1:8443 \
  -servername tickets.local \
  -verify_hostname tickets.local \
  -verify_return_error \
  -CAfile cert.pem \
  -alpn h2,http/1.1 </dev/null
```

输出结果里重点核对三行：`Verification: OK`、`ALPN protocol: h2` 和 `Protocol: TLSv1.3`。把 `-verify_hostname tickets.local` 故意改成 `-verify_hostname 127.0.0.1`，命令就会立刻报 `Hostname mismatch` 失败，因为证书 SAN 里并没有写 IP 地址。

## 独立练习

1. 为什么在生产环境如果服务端只配了自己的叶子证书、漏配了中间证书（Intermediate CA），有些浏览器能打开，而 Go 客户端或 `curl` 却报错 `x509: certificate signed by unknown authority`？
2. 测试脚本必须直连内网新节点 IP `127.0.0.1:8443`，但证书 SAN 里只有 `tickets.local`。怎样不关闭证书验证就让请求跑通？

## 参考解答

1. 桌面浏览器往往缓存或自动下载中间证书，而服务端 Go/`curl` 只信任系统根目录里内置的少数 Root CA，如果服务端不在握手中把中间证书链一起发下来，客户端无法沿着“叶子 → 中间 → 根”拼出完整信任链就会验签失败。因此部署 HTTPS 必须使用完整证书链文件（如 `fullchain.pem`）。
2. 保留 URL 中的域名 `https://tickets.local:8443/healthz`，通过 `curl --resolve tickets.local:8443:127.0.0.1 --cacert cert.pem ...`（或 Go 自定义 `Transport.DialContext` 定向目标 IP 同时保留 `TLSClientConfig.ServerName`）完成验证；生产代码严禁设置 `InsecureSkipVerify: true`。

## 官方参考

- [RFC 8446 · TLS 1.3 协议规范](https://www.rfc-editor.org/rfc/rfc8446)
- [Go · crypto/tls 标准库文档](https://pkg.go.dev/crypto/tls)
