---
id: design-final
title: 结课交付：抢票系统验收
summary: 在全新练习环境交付一次可复现的开票、并发压测、四类故障演练与恢复复盘。
isMilestone: true
milestoneBadge: 结课验收
---

## 结课交付定位与系统边界说明

在第 13 模块[从一次提交到发布与回退](#read/delivery)中，我们完成了 Kubernetes 编排、Helm 与 GitOps 交付流水线的发布回退验收；本课作为全课程的**最终结课交付（Capstone）**，聚焦于**分布式业务架构本身的正确性、并发安全与故障自愈验收**。

评审交付文档时，先给出一张完整的系统边界说明，明确 API、PostgreSQL、Redis、RabbitMQ、Relay、Worker 与 Push 各自守住的承诺，写清 `201/200/409/503` 各自代表的业务事实，以及客户端恢复未知结果所需的业务编号（`Idempotency-Key`、`order_id`、`msg_id`）。务必提供全新空环境的一键启动步骤与真实实测数据，不可用理论计算值代替压测报告，且每轮演练都要从独立干净的数据集开始。

## 基线并发验证：从 examples/booking 起步

先在仓库内置的 [本地订单示例](https://github.com/lwenn/backend-lesson/tree/main/examples/booking) 中跑通并发争抢与幂等重放基线（需 Go 1.23+ 及支持 `-race` 竞态检测的 C 编译器）：

```sh 仓库根目录执行基线并发与幂等测试
cd examples/booking
go vet ./...
go test -v -race -run 'TestRush|TestAPI' -count=10 ./...
```

`TestRush` 会用统一起跑信号唤醒 100 个并发协程争抢 10 张票：100 个不同用户应恰好产生 10 笔有效订单、余票归零；同一用户使用相同 `Idempotency-Key` 并发重放应只生成 1 笔订单；`TestAPI` 则验证越权查询隔离（404）与同键改参冲突拦截（409 `key_reused`）。注意该示例使用单进程内存存储，适合作为本机并发基线，还不能替代带 PostgreSQL + RabbitMQ 的持久化故障演练。

## 四类故障演练执行步骤与证据清单

在接好 PostgreSQL、Redis 与 RabbitMQ 的完整服务上，依次执行下面四类故障演练（**每次只注入一个故障**，留存对应的日志、SQL 查询和指标截图）：

| 演练场景 | 执行注入步骤 | 恢复动作与核对证据清单 |
| --- | --- | --- |
| **1. 提交后 HTTP 断连重放** | 保持 10 张票、100 个买家测试集；在 API 提交事务后人为中止响应连接返回 504，保存该批成功请求的用户与原 `Idempotency-Key` | 使用**原键重放**这批请求；证据：`orders` 仍为 10 笔、余票 `0`，重放响应返回 `200` 及原 `order_id` 且无 `HAVING count(*) > 1` |
| **2. Relay 发布后未回写崩溃** | 暂停或强杀刚收到 RabbitMQ 发布确认、尚未执行 `UPDATE outbox_events SET published_at=...` 的 Relay 进程 | 等待租约过期或重启 Relay 重新投递；证据：两次发送携带相同 `msg_id`，Worker `processed_events` 仅记 1 行，未重复出票 |
| **3. Worker 提交后 ACK 前崩溃** | 开启测试开关 `DEBUG_CRASH_BEFORE_ACK=1` 或 Delve 断点，在出票事务提交后、`Basic.Ack` 前杀死 Worker | 重启正常 Worker 接收 RabbitMQ 重投消息；证据：保存**两次收到同一 `msg_id` 的日志**（影响行数 `1` vs `0`）及唯一出票凭据 |
| **4. 缓存故障降级与版本回退** | ① 切断或延迟 Redis 观察详情回源降级；② 按第 13 模块方式将故障镜像从 Git 回退到稳定版本 | ① 核对下单接口 P99 未被详情穿透打垮、DB 连接池未打满；② 记录 `T0–T2` 复盘时间线及积压 `PENDING` 清零耗时 |

## 独立练习

请整理一份最终交付包（`README` + 证据目录），包含：架构边界与关键 SQL、10 票 100 买家并发报告、上述四类故障的演练时间线与数据库核对截图、以及一条**你当前系统仍无法彻底保证的承诺及其原因**。

## 参考解答

最低验收判据是“有效订单 + 余票 = 10、库存非负、无重复幂等键”，且只要仍有余票，合法请求能够顺利买到最后一张票。必须坦诚写明的**未覆盖边界**示例：若尚未接入第三方出票供应商或支付渠道的异步对账单与幂等查询接口，则本系统仅能承诺“本地交易库与消息状态机的一致性”，无法单凭本地去重表保证外部供应商在网络超时瞬间是否重复扣款或出票——这必须交由第 05 课的两账分离与日终对账流程来兜底。

## 验收清单

- [ ] 保留 10 张票、100 个买家的并发结果和重放记录。 <!-- id:design-final-1 -->
- [ ] 复现提交后断连与消费重投，核对库存、订单、出票凭据。 <!-- id:design-final-2 -->
- [ ] 提交启动、回退、恢复验证步骤，并写明仍无法保证的行为。 <!-- id:design-final-3 -->

## 官方参考

- [Google SRE · 故障复盘与实战经验教训](https://sre.google/sre-book/lessons-learned/)
- [Google SRE · SLO 落地与系统可靠性实践](https://sre.google/workbook/implementing-slos/)
