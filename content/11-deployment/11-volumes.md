---
id: volumes
title: 数据卷与容器重建
summary: 如何证明数据库数据能够跨容器生命周期保存？
---

## 写入位置决定持久性

容器可写层随容器移除而消失。命名卷独立于容器存在，绑定挂载则依赖宿主路径和权限。可持久化不代表可恢复，误写也会持久保留。

假设 PostgreSQL 把数据写入 /var/lib/postgresql/data。如果该目录没有持久化挂载，重建时使用一个新的可写层就可能看不到原来的数据。若使用命名卷，需要让新容器再次挂载同一个卷。修改宿主目录绑定时还要检查容器进程的用户是否有权读取旧文件。

## 动手验证

```sh
# 只在本地创建两个临时容器，共享一个独立练习卷
docker volume create gt-volume-demo
docker run --rm -v gt-volume-demo:/data alpine sh -c 'echo order42 >/data/probe'
docker run --rm -v gt-volume-demo:/data:ro alpine cat /data/probe
```

第一条运行命令在挂载点写入标记，容器退出后自动移除。第二个容器把同一个卷以只读方式挂载，仍应打印 order42。换用全新的卷就看不到该文件。卷保留了写入，也会保留误删和错误更新，因此还需要在独立位置保存备份。

## 独立练习

第二个容器应该读到什么？如果移到另一台没有共享存储的宿主机，卷名相同是否足够？

## 参考解答

应读到 order42。默认本地卷属于当前 Docker 主机。同名不保证同数据，切换前验证备份、恢复、挂载点和应用读取权限。数据库需要一致性备份，不能直接假设运行中的文件副本可用。

## 官方参考

- [docs.docker.com](https://docs.docker.com/engine/storage/volumes/)
