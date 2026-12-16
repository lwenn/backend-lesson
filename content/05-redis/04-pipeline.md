---
id: pipeline
title: Pipeline 与事务隔离
summary: 批量读取 40 个场次，往返延迟 2ms，怎样减少等待？
---

## 分开批量与原子性

逐条等待仅网络就约 80ms。Pipeline 一次发送多条命令再按序收回复，仍要处理每条错误。MULTI/EXEC 在执行阶段避免其他客户端命令插入，运行时错误不会回滚已成功命令。

客户端可以把 40 个读取请求连续写入连接，然后按顺序接收 40 个响应。这样省掉的是每条命令之间等待回包的时间，Redis 仍需执行所有读取。若每个结果有 1MB，一批就会积累约 40MB 回复，过大的批次会占用两端内存。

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

示例刻意使用事务来观察执行阶段的错误。MULTI 后命令先入队，EXEC 时才依次执行。SET 写入普通字符串 ticket，INCR 无法把它当整数，最后的 GET 仍可读到 ticket。对比把 SET 换成数字 7 的输出。只检查 EXEC 是否返回，可能漏掉其中一条命令的错误。

## 独立练习

判断 EXEC 中第二条命令失败后第三条能读到什么。把 40 个查询合成无限大的批次会怎样？

## 参考解答

INCR 对非整数失败，GET 仍读到 ticket。批次过大会占用回复缓冲并拖累高分位延迟。按字节和条数双重限制批次，跨节点请求按目标分组。

## 官方参考

- [redis.io](https://redis.io/docs/latest/develop/using-commands/pipelining/)
