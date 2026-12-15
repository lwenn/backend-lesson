---
id: tcp
title: TCP 握手、挥手与 TIME_WAIT
summary: 短连接压测结束后还有大量 TIME_WAIT，是否意味着进程泄漏？
---

## 谁主动关闭

握手交换初始序列号并确认双方收发能力。FIN 只结束一个方向，另一端仍可发完剩余数据。主动关闭方通常保留一段时间以便重发最后的 ACK，并隔离旧连接的迟到报文。

## 动手验证

```sh
# 本地 Linux，先启动 GoTicket
for i in $(seq 1 20); do curl -s -o /dev/null http://127.0.0.1:8080/healthz; done
ss -tan state time-wait | grep :8080
ss -tan state close-wait
```

## 独立练习

比较 TIME_WAIT 与持续增长的 CLOSE_WAIT。应先排查哪一端是否完成了 Close？

## 参考解答

CLOSE_WAIT 表明已收到对端 FIN，本端仍未完成关闭。结合进程持有的描述符确认是否遗漏释放。短连接引起的 TIME_WAIT 可通过连接复用减少，不应看到计数就调整内核参数。

## 官方参考

- [www.rfc-editor.org](https://www.rfc-editor.org/rfc/rfc9293)
