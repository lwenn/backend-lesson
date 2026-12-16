---
id: tcp
title: TCP 握手、挥手与 TIME_WAIT
summary: 短连接压测结束后还有大量 TIME_WAIT，是否意味着进程泄漏？
---

## 谁主动关闭

假设客户端的初始序列号是 100，服务端是 700。客户端发 SYN 后进入 SYN_SENT。服务端回 SYN+ACK，携带自己的 700 和确认号 101，进入 SYN_RECV。客户端再回 ACK 701。确认号表示下一次期待的序列号，SYN 各占一个位置。最后一次 ACK 让服务端知道自己的起始序列号也被对方收到。

关闭时，先发 FIN 的一侧进入 FIN_WAIT_1，收到确认后进入 FIN_WAIT_2。对端收到 FIN 后进入 CLOSE_WAIT，应用读完已有数据将看到 EOF。待它也关闭发送方向，就发出 FIN 并进入 LAST_ACK。主动侧确认这个 FIN 后通常进入 TIME_WAIT。若最后一次确认丢失，仍能回应重传的 FIN。确认和 FIN 可以合并，因此抓包时未必正好有四个报文。

握手交换初始序列号并确认双方收发能力。FIN 只结束一个方向，另一端仍可发完剩余数据。主动关闭方通常保留一段时间以便重发最后的 ACK，并隔离旧连接的迟到报文。

## 动手验证

```sh
# 本地 Linux，先启动 GoTicket
for i in $(seq 1 20); do curl -s -o /dev/null http://127.0.0.1:8080/healthz; done
ss -tan state time-wait | grep :8080
ss -tan state close-wait
```

每次启动 curl 都会结束一个进程，便于制造短连接。先读 ss 的 Local Address 和 Peer Address 两列。若本地是临时端口、对端为 8080，当前行描述调用方。若本地为 8080，描述服务端。两端同机时尤其容易看反。停止压测后间隔采样，比较新增连接速率和旧状态消退速度。

## 独立练习

比较 TIME_WAIT 与持续增长的 CLOSE_WAIT。应先排查哪一端是否完成了 Close？

## 参考解答

CLOSE_WAIT 表明已收到对端 FIN，本端仍未完成关闭。结合进程持有的描述符确认是否遗漏释放。短连接引起的 TIME_WAIT 可通过连接复用减少，不应看到计数就调整内核参数。

## 官方参考

- [www.rfc-editor.org](https://www.rfc-editor.org/rfc/rfc9293)
