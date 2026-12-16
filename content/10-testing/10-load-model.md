---
id: load-model
title: 并发用户与到达率模型
summary: 服务变慢后压测请求数也变少，图表却显示错误率下降。
---

## 闭环与开环

固定用户每次等回复再发送，服务越慢压力越小。恒定到达率按时钟启动新迭代，更适合模拟持续售票流量。压测机本身的并发上限也可能导致遗漏。

固定 20 名用户且不设置思考时间，每次响应耗时 100ms 时，理想情况下每秒可发约 200 次。若响应变成 1 秒，速率自然降到约 20 次。实际开票中后来的人不会等先前的买家完成，因此还需要独立于响应速度的到达率实验。

## 动手验证

```javascript
// 本地 k6 脚本，保存为 arrival.js
import http from 'k6/http';
export const options={scenarios:{sale:{executor:'constant-arrival-rate',rate:20,timeUnit:'1s',duration:'30s',preAllocatedVUs:20,maxVUs:60}}};
export default function(){http.get('http://127.0.0.1:8080/healthz')}
```

保存为 health.js，启动本机 API 后执行 `k6 run health.js`。目标是每秒开始 20 次迭代，30 秒共 600 次。若一次迭代耗时 2 秒，就需要约 40 名同时工作的虚拟用户。核对实际启动数、错误率和 dropped_iterations，后者出现时要检查负载生成端是否还有执行名额。

## 独立练习

执行 k6 run arrival.js。若每次请求耗时 4 秒，60 个虚拟用户能否维持目标？如何判断压测结果是否有效？

## 参考解答

理想需要约 80 个并发，60 个不足。对照实际开始数、dropped_iterations 和完成量。健康检查只验证工具与 HTTP 基线，下单压测还需准备独立场次并核对最终库存。

## 官方参考

- [grafana.com](https://grafana.com/docs/k6/latest/using-k6/scenarios/concepts/open-vs-closed/)
