---
id: ck-distinct
title: 精确去重与近似基数
summary: 运营想知道购票人数，财务想知道已出票张数。
extra: true
---

## 先定义去重键

同一用户可买多张票，同一张票也可能因消息重试被重复投递。“今天有多少人买票”、“卖了多少张票”、“收到多少条消息”需要完全不同的计数口径：先明确一行原始数据只代表一次投递事件，按行数算销量会受重放干扰，把去重键选成 `user_id` 算成购票人数又会低估出票张数。

此外还要区分**精确去重**与**近似基数**：

- `uniqExact` 在内存里维护去重集合的完整哈希表，结果绝对准确，但当独立键达到千万甚至上亿级时内存开销会线性膨胀，甚至触发内存超限。
- 近似算法大多基于 **HyperLogLog（HLL）** 思想：把每个输入元素做均匀哈希后看二进制表示里的“前导零个数”。直觉上，要随机碰到一个前导连续有 $k$ 个 0 的哈希值，概率大约是 $2^{-(k+1)}$；就像抛硬币连续出现 10 次正面的次数越多，说明背后尝试的独立人数越多。HLL 把数据按前几位分入多个桶（寄存器），取各桶最大前导零位数做调和平均，从而只用几 KB 到几十 KB 固定内存就能估算上亿级基数。

## 四种常用去重函数的权衡

ClickHouse 针对不同精度和内存预算提供了多个 `uniq*` 聚合函数，设计看板与对账 SQL 前应先对照选型：

| 函数 | 底层机制 | 典型内存占用 | 误差特征 | 适用场景 |
| --- | --- | --- | --- | --- |
| `uniqExact` | 精确哈希集合 | 随基数线性增长（很大） | 0 误差（精确） | 财务对账、订单/票号核销数 |
| `uniq` | 自适应哈希采样（ClickHouse 推荐近似默认） | 固定有界（约几十 KB~几 MB） | 通常小于 1% | 大盘 UV 趋势、高基数监控 |
| `uniqCombined` | 数组 -> 哈希表 -> HLL 分阶段切换 | 小基数省内存，大基数约 96 KB | 小基数精确，大基数约 <1% | 既有多场小活动又有大促 UV 的通用看板 |
| `uniqHLL12` | 固定 4096 桶 HyperLogLog | 极小且恒定（约 2.5 KB） | 标准误差约 1.6% | 极度内存受限的超大规模估算 |

## 动手验证：同库对照精确与近似结果

先用一组四行的手工数据确认不同去重键的业务含义：用户 `1` 的票 `10` 被重复投递了两次，票 `11` 是用户 `1` 买的另一张票，用户 `2` 买了票 `12`。总行数 4、独立用户 2、独立票号 3。

```sql ClickHouse · 区分投递数、人数与票数
SELECT
  count() AS raw_rows,
  uniqExact(user_id) AS buyers,
  uniqExact(ticket_id) AS unique_tickets
FROM values('user_id UInt64, ticket_id UInt64', (1, 10), (1, 10), (1, 11), (2, 12));
```

接着用 `numbers(200000)` 构造一份约 12 万独立用户、20 万条投递记录的模拟样本，同屏对比 `uniqExact`、`uniq`、`uniqCombined` 与 `uniqHLL12` 的计数差异与相对偏差：

```sql ClickHouse · 同库对比精确与近似基数
SELECT
  count() AS total_events,
  uniqExact(user_id) AS exact_uv,
  uniq(user_id) AS uniq_uv,
  uniqCombined(user_id) AS combined_uv,
  uniqHLL12(user_id) AS hll12_uv
FROM (
  SELECT cityHash64(number % 120000) AS user_id
  FROM numbers(200000)
);
```

你会看到 `exact_uv` 严格等于 `120000`，而 `uniq`、`uniqCombined` 和 `uniqHLL12` 往往落在 `119xxx` 到 `121xxx` 之间。在实时运营大盘里不到 1% 的误差完全可接受，能换来极低内存占用；但财务结算与票务对账必须坚持使用 `uniqExact` 或先去重后的明细表，并且要单独处理退款、冲正与金额冲突。

## 独立练习

手算第一段 SQL 的三列输出。如果第 3 张票在次日发生退款，按“出票日回溯扣减”和按“退款日扣减净销量”在设计表结构与查询口径上有什么区别？

## 参考解答

第一段三列结果分别为 `4`、`2`、`3`。若按出票日回溯修正，需要保留原出票时间并在查询时把对应订单的正负事件聚合抵消；若按退款日扣减净销量，则以退款事件自身的时间归入次日，算出的当日净销量可能为负。无论哪种口径，都必须保留原单据编号与冲正事件 ID，确保同一条退款消息重放时只扣减一次。

## 官方参考

- [ClickHouse · uniqExact 精确去重](https://clickhouse.com/docs/sql-reference/aggregate-functions/reference/uniqexact)
- [ClickHouse · uniq 与近似基数函数](https://clickhouse.com/docs/sql-reference/aggregate-functions/reference/uniq)
- [ClickHouse · uniqCombined 组合基数](https://clickhouse.com/docs/sql-reference/aggregate-functions/reference/uniqcombined)
