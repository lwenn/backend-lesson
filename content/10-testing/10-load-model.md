---
id: load-model
title: 并发用户与到达率模型
summary: 服务变慢后压测请求数也变少，图表却显示错误率下降。
---

## 闭环与开环

> 工作目录：在一个终端进入 `examples/booking` 运行 `go run .` 启动本机服务，另一个终端在任意工作目录运行 `k6 run arrival.js`。

传统“固定 N 个虚拟用户（VU）循环发请求”属于**闭环模型（Closed Model）**：每个用户必须等上一条请求收到响应后，才发起下一条请求。如果服务端因为数据库锁等待突然变慢，每个请求从 `100ms` 拖长到 `1s`，20 个虚拟用户的总吞吐就会被迫从 `200 req/s` 自动降到 `20 req/s`——压测机“体贴地”帮服务端减了压，从而把原本会发生的排队雪崩掩盖掉，这就是著名的 **Coordinated Omission（协调遗漏）** 现象。

而真实抢票场景下，新买家不会等前面排队的人结完账才点进来，流量是由外部时钟驱动的**开环模型（Open Model）**：即使服务变慢，请求仍以恒定到达率（如每秒 20 次）不断涌入。

```text 闭环模型 vs 开环模型（constant-arrival-rate）
闭环（固定 20 VU 循环）：服务变慢 -> 压测速率被动下滑，隐藏雪崩
  VU ──► [请求 100ms] ──► 收到响应 ──► 立刻下一发  （理想 200 req/s）
  VU ──► [请求 1000ms (变慢)] ──► 干等... ──► 下一发（降到 20 req/s！错误率反而不显眼）

开环（恒定到达率 20/s）：按时钟准点发车，暴露真实排队与超时
  时钟滴答 (每 50ms) ──► 分配空闲 VU 发请求 ──► 若旧 VU 未归还，立即从预留池补新 VU
                                                  若达到 maxVUs 仍不够 -> 记为 dropped_iterations
```

## 动手验证：运行开环到达率压测

下面使用 **k6** 的 `constant-arrival-rate` 执行器编写 `arrival.js`：目标是 30 秒内每秒稳定启动 20 次迭代（总计 600 次）。

```javascript arrival.js
import http from 'k6/http'

export const options = {
  scenarios: {
    sale: {
      executor: 'constant-arrival-rate',
      rate: 20,
      timeUnit: '1s',
      duration: '30s',
      preAllocatedVUs: 20,
      maxVUs: 60,
    },
  },
}

export default function () {
  http.get('http://127.0.0.1:8080/healthz')
}
```

先在一个终端启动 `examples/booking` 示例服务（确保 `127.0.0.1:8080` 可访问），再在另一终端把上方脚本保存为 `arrival.js` 并运行：

```sh 运行开环压测
k6 run arrival.js
```

查看运行结束后的汇总指标，重点核对三项数字：实际发起的 `iterations` 计数是否接近 `600`、HTTP 请求失败率 `http_req_failed`，以及最关键的 **`dropped_iterations`**。如果单次请求耗时升高到 `2s`，同时在途至少需要 `20 × 2 = 40` 个并发 VU，此时 `maxVUs: 60` 还能顶得住；一旦耗时继续恶化或者并发池上限不够，k6 无法按时钟准时发车，未发出的迭代就会计入 `dropped_iterations`——看到这个指标非零，意味着**压测机本身已经发生资源或 VU 配额瓶颈**，不能把偏低的错误率直接当作系统稳定的证据。

## 独立练习

继续基于上面的 `arrival.js`（`rate: 20`、`timeUnit: '1s'`、`maxVUs: 60`）估算：如果接口每次请求平均耗时变成 `4` 秒，60 个最大虚拟用户能否维持每秒 20 次的目标到达率？评判一次压测报告是否可信，除了 P99 延迟和错误率，还必须核对哪几项数据？

## 参考解答

不能维持。在途耗时 4 秒、每秒到达 20 个请求时，按利特尔法则（Little's Law，$L = \lambda W$）稳定需要 `20 × 4 = 80` 个并发 VU。`maxVUs` 设为 `60` 时，最多只能支撑约 `15 req/s`，其余迭代会触发 `dropped_iterations`。评判压测是否有效，必须核对实际完成迭代数是否符合 `rate × duration`、`dropped_iterations` 是否为 0、压测端 CPU/端口未耗尽；同时记住 `/healthz` 只验证了工具和 HTTP 基线，真实抢票压测还需准备独立场次和差异化幂等键并核对最终库存守恒。

## 官方参考

- [Grafana k6 · Open vs Closed 模型概念](https://grafana.com/docs/k6/latest/using-k6/scenarios/concepts/open-vs-closed/)
- [Grafana k6 · Constant Arrival Rate 执行器](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/constant-arrival-rate/)
