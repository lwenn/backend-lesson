---
id: graf
title: Grafana 看板与异常定位
summary: 把一张图变成一次排障的起点。先看订单量和用户影响，再对照下游压力与慢调用。
---

## 本地启动与接入数据源

用下面这份最小 Docker Compose 片段可以在本机快速拉起 **Prometheus + Grafana**（假设 Go API 跑在宿主机 `127.0.0.1:8080`，因此在 `prometheus.yml` 中使用 `host.docker.internal:8080` 作为抓取目标）：

```yaml deploy/observability/docker-compose.yml
services:
  prometheus:
    image: prom/prometheus:v2.54.1
    extra_hosts:
      - "host.docker.internal:host-gateway"
    volumes:
      - ./prometheus.yml:/etc/prometheus/prometheus.yml:ro
    ports:
      - "127.0.0.1:9090:9090"

  grafana:
    image: grafana/grafana:11.2.2
    ports:
      - "127.0.0.1:3000:3000"
    depends_on:
      - prometheus
```

启动后访问 `http://127.0.0.1:3000`（默认账号密码 `admin/admin`），把 Prometheus 加为数据源（同 Compose 网络下 URL 填 `http://prometheus:9090`），在 Explore 验证 `up` 查询返回 `1` 后再新建 Dashboard。

| 面板 | 展示方式与 Unit 选择 | 先查什么 |
| --- | --- | --- |
| 请求速率 | Time series，Unit 选 `reqps`（按 `route` 分组） | 是整体流量突增还是单一路由异常？ |
| 5xx 错误比例 | Stat / Time series，**Unit 必须选 `Percent (0.0-1.0)`** | 区分无流量、无错误和抓取中断 |
| P99 延迟 | Time series，Unit 选 `seconds (s)` | 按核心下单路由筛选，观察尾延迟变化 |
| 积压或连接池等待 | Time series，按实际埋点选单位 | 下游饱和是否发生在接口变慢之前？ |

注意 5xx 错误率公式算出来的是 `0.012` 这样的比率小数，因此 Grafana 面板 Unit 必须选 **`Percent (0.0-1.0)`**（显示为 `1.2%`）；如果误选成 `Percent (0-100)`，图表会把 1.2% 错显为 `0.012%`，极易误导判断。建议把请求量、错误率和延迟并排放在首屏，避免只看错误绝对数误判影响面。

## 让一张图能按路由筛选

在 Dashboard Settings → Variables 新建 Query 变量 `route`，选择 Prometheus 的 `Label values`，标签填 `route`，指标填 `http_requests_total`。开启 Multi-value 多选时，查询语句使用正则匹配 `route=~"$route"`：

```promql Grafana 面板 · PromQL
sum by (route) (
  rate(http_requests_total{job="goticket-api",route=~"$route"}[$__rate_interval])
)
```

这里使用了 Grafana 专属变量 **`$__rate_interval`** 而不是写死 `[5m]`：Grafana 会根据数据源的 `Scrape interval` 与当前图表缩放步长自动计算区间（确保至少覆盖 4 倍抓取间隔），既能防止放大时间窗时图线锯齿抖动，也能避免缩小时采样点不足返回空图。

## 把时间线与日志、Trace 对上

给每次版本发布打上 Grafana Annotation（注释线）。在第一个异常拐点前后几分钟对照错误日志，取出 `trace_id` 跳转到 Tempo 或 Jaeger；接入 Loki 时可配置 Derived Fields 一键跳往追踪面板。最后把做好的 Dashboard 导出 JSON 纳入 Git 版本管理。

## 容易忽略的细节

- 用一个请求量极低的测试路由验证空值处理：分母加上 `> 0` 后，无流量时段图表会显示 `No data`，不要用 `or vector(0)` 强行填成 `0%` 掩盖采集中断（结合 `up` 面板区分无流量与服务宕机）。
- 若发现发布前延迟曲线就已经开始抬升，不能仅凭时间接近就把发布认定为唯一根因，务必保留发布前后的正常样本与慢样本做对照。

## 官方参考

- [Grafana · 创建看板与面板配置](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/create-dashboard/)
- [Grafana · 内置变量 $__rate_interval 说明](https://grafana.com/docs/grafana/latest/datasources/prometheus/#using-__rate_interval)
- [Grafana · Docker 部署指南](https://grafana.com/docs/grafana/latest/setup-grafana/installation/docker/)
