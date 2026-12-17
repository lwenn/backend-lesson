---
id: mysql
title: MySQL 读写路径与 InnoDB 索引
summary: 沿着「按用户查最近 20 笔订单」这条 SQL，对照 PostgreSQL 与 MySQL 8.4 的存储和查询计划。
extra: true
---

## 聚簇索引与二级索引回表路径

在 PostgreSQL 中，表数据保存在独立的堆表（Heap）里，所有 B+ 树索引都指向物理地址 `ctid`；而在 MySQL 的 **InnoDB** 存储引擎中，数据本身就是按照**主键顺序**存放在一颗 B+ 树里的——这棵主树叫**聚簇索引（Clustered Index）**，它的叶子节点直接存放整行记录。

至于在普通列上建的二级索引（如 `(user_id, created_at DESC, id DESC)`），叶子节点里存的不是物理行指针，而是**对应的主键值**。因此查不在索引里的列（如 `note`）时，InnoDB 必须先查二级索引拿到 `id`，再去聚簇索引走一遍树搜索（称为**回表**）：

```text InnoDB 聚簇索引与二级索引回表示意图
1. 查询覆盖列 (SELECT id, created_at): 只走二级索引 idx_user_time (Covering Index)
   二级索引树: [(user_id=7, 18:00, pk=105)] ──▶ 已包含 id 与 created_at，直接返回！

2. 查询非覆盖列 (SELECT id, created_at, note): 必须回表聚簇索引
   二级索引树: [(user_id=7, 18:00, pk=105)] ──拿到主键 pk=105──┐
                                                                ▼
   聚簇索引树 (按 id 组织): ... ──▶ 叶子 [id=105 | user_id=7 | created_at | note='seat A']
```

正因为所有二级索引都要冗余存储一份主键值，InnoDB 表的主键应尽量紧凑有序（如自增 `BIGINT`），使用宽大的随机字符串（如 36 字节随机 UUID）会让全部二级索引成倍膨胀并引发页分裂。

| 对比维度 | PostgreSQL | MySQL · InnoDB |
| --- | --- | --- |
| 整行存储与寻址 | 所有索引统一指向堆表 `ctid(页, 槽)` | 行数据直接存于主键聚簇索引；二级索引存主键值 |
| 默认隔离级别 | `READ COMMITTED`（读已提交） | `REPEATABLE READ`（可重复读，配合间隙锁） |
| 慢查询分析 | `EXPLAIN (ANALYZE, BUFFERS)` | `EXPLAIN ANALYZE`（树形展示 `actual time` 与 `loops`） |
| 历史版本实现 | 堆内多版本元组（靠 `VACUUM` 回收） | `undo log` 回滚段链（靠 `purge` 线程清理） |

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

用空白 MySQL 练习库，固定使用 InnoDB。第一条查询只取索引中已有的 `id` 与 `created_at`（可走覆盖索引免回表），第二条额外要求读取 `note`（必须回表）。检查执行树，解释两次访问路径的差异：

```sql MySQL 8.4 · sales.sql
CREATE TABLE sales (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL,
  created_at DATETIME(6) NOT NULL,
  note VARCHAR(255),
  KEY idx_user_time (user_id, created_at DESC, id DESC)
) ENGINE=InnoDB;

INSERT INTO sales(user_id, created_at, note)
VALUES (7, NOW(6), 'seat A'), (7, NOW(6), 'seat B'), (8, NOW(6), 'seat C');

EXPLAIN ANALYZE
SELECT id, created_at FROM sales
WHERE user_id = 7 ORDER BY created_at DESC, id DESC LIMIT 20;

EXPLAIN ANALYZE
SELECT id, created_at, note FROM sales
WHERE user_id = 7 ORDER BY created_at DESC, id DESC LIMIT 20;
```

在两份执行计划中找出实际行数、循环次数，并用 `EXPLAIN` 确认 `Extra` 列是否出现 `Using index`（覆盖索引）。若表只有 3 行，优化器可能直接扫描全表，可自行用循环或递归 CTE 扩充到数万行再执行 `ANALYZE TABLE sales;` 复测。

## 一笔提交涉及哪些日志

用 `undo` 解释事务回滚和一致性读历史版本，用 `redo` 解释崩溃后重做已修改的数据页，用 `binlog` 解释主从复制和按时间点恢复。三者各自的职责与协同机制将在[下一课](#read/innodb-logs)深入拆解。

## 容易忽略的细节

- 三行极小样本很容易让优化器直接选全表扫描（`Table scan`）。扩大样本并更新统计信息后，再分别查询稀有 `user_id` 和热门 `user_id` 对比执行树，观察扫描行数与实际耗时差异。
- 在 InnoDB 中，如果一张表没有显式声明主键，引擎会自动选第一个非空唯一索引或隐式生成 6 字节隐藏 `ROW_ID` 作为聚簇键——建表时务必显式声明有明确序的 `PRIMARY KEY`。

## 官方参考

- [MySQL · 事务隔离级别](https://dev.mysql.com/doc/refman/8.4/en/innodb-transaction-isolation-levels.html)
- [MySQL · InnoDB 索引与锁机制](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking.html)
- [MySQL · EXPLAIN 执行计划](https://dev.mysql.com/doc/refman/8.4/en/using-explain.html)
- [MySQL · Docker 快速部署](https://dev.mysql.com/doc/refman/8.4/en/docker-mysql-getting-started.html)
