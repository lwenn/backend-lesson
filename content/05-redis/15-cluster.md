---
id: cluster
title: Cluster 槽位与多键操作
summary: 单节点运行正常的 Lua 脚本迁到集群后出现 CROSSSLOT。
---

## 按键分区

Redis Cluster 把键映射到 16384 个槽，单次多键脚本要求相关键同槽。非空花括号片段可作为哈希标签。MOVED 提示更新槽映射，ASK 表示临时迁移重定向。

## 动手验证

```sh
# 需要启用 Cluster 的本地节点
redis-cli CLUSTER KEYSLOT 'event:{42}:quota'
redis-cli CLUSTER KEYSLOT 'event:{42}:used'
```

## 独立练习

两个键会落到同槽吗？为了避免报错，把全站所有键都打上同一个标签可行吗？

## 参考解答

两者使用 42 计算槽位。全站一个标签会把负载集中在一个槽，失去分片能力。按最小原子操作范围选择标签，再评估单个爆款场次的峰值。

## 官方参考

- [redis.io](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/)
