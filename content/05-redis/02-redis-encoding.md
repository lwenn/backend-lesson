---
id: redis-encoding
title: 对象编码与内存成本
summary: 相同数量的场次，为什么一组 Hash 占用突然变大？
---

## 紧凑编码有阈值

小型 Hash 可能使用 listpack，按顺序扫描减少对象开销。元素过多或值过长时可能转为哈希表，查找更直接，但需要额外指针和桶。具体阈值随版本和配置变化。

存三个很短的字段时，若给每个字段都分配独立对象和索引，管理信息可能比业务内容还大。紧凑表示把多项数据连续存放，省掉一部分指针和分配成本。代价是查一个字段时可能要顺序检查前面的项。元素变多后，这种扫描会变贵，哈希表的额外空间才更值得。

## 动手验证

```sh
redis-cli HSET demo:event:7 title Show stock 10
redis-cli OBJECT ENCODING demo:event:7
redis-cli MEMORY USAGE demo:event:7
redis-cli EXPIRE demo:event:7 300
```

先记录一个只有标题和库存的 Hash 的编码与字节数。用 `redis-cli CONFIG GET 'hash-max-listpack-*'` 查看本机阈值，再在独立测试键中逐渐增加字段。每次同时记录字段个数、最长值和占用。只删除新增字段未必恢复原编码，要用新键做对照。

## 独立练习

在本地副本上增加一个 1KB 字段，比较编码和每条记录占用。删除该字段后能假定恢复原编码吗？

## 参考解答

不能假定自动回退。按真实字段长度分布取样，同时计入键名、过期信息和分配器开销。不要用一个超大 Hash 换取较少的顶层键。

## 官方参考

- [redis.io](https://redis.io/docs/latest/commands/object-encoding/)
