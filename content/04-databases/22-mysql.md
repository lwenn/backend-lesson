---
id: mysql
title: MySQL 读写路径与 InnoDB 索引
summary: 沿着「按用户查最近 20 笔订单」这条 SQL，对照 PostgreSQL 与 MySQL 8.4 的存储和查询计划。
extra: true
---

## 从一条订单查到一整页

InnoDB 通常以主键组织聚簇索引，叶子记录存放行数据。二级索引叶子携带主键，查询缺失列时还要回到聚簇索引。选择较短的主键能降低多个二级索引的成本。

| 问题 | PostgreSQL | MySQL · InnoDB |
| --- | --- | --- |
| 读取整行 | 一般从索引定位堆元组 | 按主键遍历聚簇索引 |
| 默认隔离级别 | 读已提交 | 可重复读 |
| 定位慢查询 | EXPLAIN (ANALYZE, BUFFERS) | EXPLAIN ANALYZE，观察 actual rows 与 loops |
| 查看历史版本 | 堆中的多个元组版本 | 沿 undo 链重建可见版本 |

假设二级索引按用户和时间排序。找到用户 7 的最近订单后，索引项中已经包含主键，因此只返回时间和 ID 可以直接从索引得到。再要求返回备注时，通常要用每个主键去聚簇索引找到完整记录。主键越宽，每个二级索引保存这些标识所占的空间也越大。

## 在本机准备练习库

以下命令启动一个不开放宿主机端口的练习容器。口令由你在终端输入，不要复用真实环境凭据。等待初始化完成后，在两个终端分别执行最后一行，按提示输入相同口令。

```sh 本地容器 · Bash
read -rsp "Local MySQL password: " MYSQL_ROOT_PASSWORD
export MYSQL_ROOT_PASSWORD
docker run -d --name gt-mysql -e MYSQL_ROOT_PASSWORD \
  -e MYSQL_DATABASE=goticket_lab mysql:8.4
unset MYSQL_ROOT_PASSWORD
docker logs --tail 12 gt-mysql
# 等待实例就绪，然后在两个终端分别执行
docker exec -it gt-mysql mysql -uroot -p goticket_lab
```

## 建一张独立的销售表

用空白 MySQL 练习库，固定使用 InnoDB。第一条查询需要用户、时间和订单号，第二条还要读备注。检查执行树，解释两次访问路径为什么可能不同。

```sql MySQL 8.4 · sales.sql
CREATE TABLE sales (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL,
  created_at DATETIME(6) NOT NULL,
  note VARCHAR(255),
  KEY idx_user_time (user_id, created_at DESC, id DESC)
) ENGINE=InnoDB;

INSERT INTO sales(user_id, created_at, note)
VALUES (7,NOW(6),'seat A'),(7,NOW(6),'seat B'),(8,NOW(6),'seat C');
EXPLAIN ANALYZE SELECT id, created_at FROM sales
 WHERE user_id=7 ORDER BY created_at DESC,id DESC LIMIT 20;
EXPLAIN ANALYZE SELECT id, created_at, note FROM sales
 WHERE user_id=7 ORDER BY created_at DESC,id DESC LIMIT 20;
```

在两份执行计划中找实际行数、循环次数和是否出现覆盖索引读取。先比较同一批数据，再扩大样本。若查询只返回 20 行却扫描数万行，应继续观察用户过滤条件能否在索引中提前缩小范围。

## 一笔提交涉及哪些日志

用 undo 解释回滚和历史版本，用 redo 解释崩溃后重做已记录的修改，用 binlog 解释复制和按时间点恢复。把备份恢复到另一个本地库，再比较表行数与校验结果。

一笔订单尚未提交时，其他快照可能要查看更新前的余票。若进程在提交后崩溃，恢复又需要知道已经发生了哪些页面修改。复制端则要知道应应用哪些变更。这三个不同的读取者分别解释了为什么需要不同用途的日志。

## 容易忽略的细节

- 三行数据可能让优化器直接扫描全表。扩大样本并更新统计信息，比较读取的行数，不能只看是否出现索引名。
- 如果表只占一个数据页，顺序读完可能比查索引再回表更便宜。用同一批数据分别查询稀有值和常见值，记录两次计划中预计返回的行数，再核对实际分布。

## 官方参考

- [MySQL · 事务隔离](https://dev.mysql.com/doc/refman/8.4/en/innodb-transaction-isolation-levels.html)
- [InnoDB · 锁](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking.html)
- [MySQL · EXPLAIN](https://dev.mysql.com/doc/refman/8.4/en/using-explain.html)
- [MySQL · Docker 部署](https://dev.mysql.com/doc/refman/8.4/en/docker-mysql-getting-started.html)
