---
id: eviction
title: 过期、淘汰与容量规划
summary: 设置了 30 分钟有效期，节日前为什么几分钟就未命中？
---

## 两条删除路径

过期由 TTL 决定，内存压力下还可能提前淘汰。allkeys 策略可选择无期限键，volatile 策略仅选择设置过期时间的键。noeviction 会拒绝需要额外内存的写入。

## 动手验证

```sh
redis-cli INFO memory
redis-cli INFO stats | grep -E 'evicted_keys|expired_keys|keyspace_'
redis-cli CONFIG GET maxmemory-policy
```

## 独立练习

分别在压测前后取样，过期增加 30、淘汰增加 8000。先延长 TTL 能解决吗？

## 参考解答

不能，存活数据可能更多。先算单位时间的计数增量，核对热集合字节数和可用容量。丢失会改变交易正确性的幂等记录不应仅存在可淘汰缓存里。

## 官方参考

- [redis.io](https://redis.io/docs/latest/develop/reference/eviction/)
