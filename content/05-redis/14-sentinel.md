---
id: sentinel
title: Sentinel 与主从切换
summary: 主节点故障后，客户端如何找到新主，已经确认的写会怎样？
---

## 发现故障与授权切换

单个 Sentinel 先判断主观下线，足够监视者同意才形成客观下线。真正执行切换还需要多数派授权。客户端按服务名向多个 Sentinel 查询地址并重建连接。

## 动手验证

```sh
# 在本地 Sentinel 实验环境查询，替换服务名
redis-cli -p 26379 SENTINEL get-master-addr-by-name mymaster
redis-cli -p 26379 SENTINEL ckquorum mymaster
```

## 独立练习

三个监视者、quorum 为 1，只剩一个在线时能够独自完成故障转移吗？

## 参考解答

无法获得多数票。即使成功切换，异步复制也可能丢失已答复的写入。故障恢复演练应验证连接重建、缓存重建和未知结果的处理，而不只检查主节点地址。

## 官方参考

- [redis.io](https://redis.io/docs/latest/operate/oss_and_stack/management/sentinel/)
