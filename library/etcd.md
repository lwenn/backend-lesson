---
name: etcd
category: 微服务与治理
level: 进阶
summary: 通过修订号、租约与一致性事务协调服务状态。
repo: https://github.com/etcd-io/etcd
docs: https://pkg.go.dev/go.etcd.io/etcd/client/v3
related:
- discovery
- raft
- lease
---

## 在 GoTicket 中的职责

按前缀读取端点列表并保存返回修订号，从下一个修订开始订阅。短暂失联可以续接，压缩后需要重新拉取。续租失败应停止依赖租约的工作。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get go.etcd.io/etcd/client/v3
go doc go.etcd.io/etcd/client/v3
```

## 接入片段

```go
// cli 是已配置本地测试地址的 clientv3.Client
r,err:=cli.Get(ctx,"/demo/api/",clientv3.WithPrefix())
if err!=nil{return err}
changes:=cli.Watch(ctx,"/demo/api/",clientv3.WithPrefix(),clientv3.WithRev(r.Header.Revision+1))
for batch:=range changes { if batch.Err()!=nil{return batch.Err()} }
```

## 选型与排错

在另一终端添加和删除练习键，检查事件修订号。高频库存计数不宜放进协调存储。若仅需集群内服务发现，先评估现成的 Kubernetes Service。
