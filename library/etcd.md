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

假设首次读取返回修订号 80，注册信息在读取结束和订阅建立之间更新到 81。从 81 开始订阅就能补到这次变化。先用读取结果初始化地址表，后续按事件增删。若服务端已压缩掉需要的历史版本，客户端应重新读取完整地址表，再根据新的修订号订阅。

## 选型与排错

在另一终端添加和删除练习键，检查事件修订号。高频库存计数不宜放进协调存储。若仅需集群内服务发现，先评估现成的 Kubernetes Service。
