---
id: pipeline
title: Pipeline 与事务隔离
summary: 批量读取 40 个场次，往返延迟 2ms，怎样减少等待？
---

## 分开批量与原子性

逐条等待仅网络就约 80ms。Pipeline 一次发送多条命令再按序收回复，仍要处理每条错误。MULTI/EXEC 在执行阶段避免其他客户端命令插入，运行时错误不会回滚已成功命令。

## 动手验证

```sh
redis-cli <<'END'
MULTI
SET demo:qty ticket EX 120
INCR demo:qty
GET demo:qty
EXEC
END
```

## 独立练习

判断 EXEC 中第二条命令失败后第三条能读到什么。把 40 个查询合成无限大的批次会怎样？

## 参考解答

INCR 对非整数失败，GET 仍读到 ticket。批次过大会占用回复缓冲并拖累高分位延迟。按字节和条数双重限制批次，跨节点请求按目标分组。

## 官方参考

- [redis.io](https://redis.io/docs/latest/develop/using-commands/pipelining/)
