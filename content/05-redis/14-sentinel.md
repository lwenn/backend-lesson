---
id: sentinel
title: Sentinel 与主从切换
summary: 主节点故障后，客户端如何找到新主，已经确认的写会怎样？
---

## 发现故障与授权切换

单个 Sentinel 先判断主观下线，足够监视者同意才形成客观下线。真正执行切换还需要多数派授权。客户端按服务名向多个 Sentinel 查询地址并重建连接。

设三台 Sentinel 的 quorum 为 2。只有一台看不到主库时，可能只是它自己的网络异常。另一台也确认不可达时才达到客观下线条件。随后由候选 Sentinel 请求多数授权，选出执行者并选择合适的副本提升为主。其他副本再改为跟随新主。

## 动手验证

```sh
# 在本地 Sentinel 实验环境查询，替换服务名
redis-cli -p 26379 SENTINEL get-master-addr-by-name mymaster
redis-cli -p 26379 SENTINEL ckquorum mymaster
```

入门 Compose 启动的是独立 Redis，未提供 26379 的监控服务。此实验需要已配置主从和 Sentinel 的本地环境。第一条命令返回当前主库地址，第二条检查是否具备达到法定数量和授权多数的条件。切换后还要看应用能否重新发现地址并丢弃失效连接。

## 独立练习

三个监视者、quorum 为 1，只剩一个在线时能够独自完成故障转移吗？

## 参考解答

无法获得多数票。即使成功切换，异步复制也可能丢失已答复的写入。故障恢复演练应验证连接重建、缓存重建和未知结果的处理，而不只检查主节点地址。

## 官方参考

- [redis.io](https://redis.io/docs/latest/operate/oss_and_stack/management/sentinel/)
