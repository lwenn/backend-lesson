---
name: Consul
category: 微服务与治理
level: 选修
summary: 将服务注册、健康检查和 DNS 查询结合起来。
repo: https://github.com/hashicorp/consul
docs: https://developer.hashicorp.com/consul/docs
related:
- discovery
- service-dns
---

## 在 GoTicket 中的职责

为每个 API 实例设置唯一 ID，注册真实可达地址和检查。查询端只选择通过检查的实例，还要处理缓存过期前端点已经失效的情况。

## 最小实验

```sh
# 本地 Consul 测试代理
consul catalog services
curl -fsS 'http://127.0.0.1:8500/v1/health/service/ticket-api?passing=true'
```

先在练习环境登记两个同名、端口不同的实例，为每个实例配置健康检查。停掉其中一个，等检查连续失败后比较服务目录与带 `passing=true` 的健康查询。前者仍可能列出服务名称，后者应排除故障实例。若调用方还在选旧地址，再查它上次刷新的时间。

## 选型与排错

空列表时核实服务名、区域和检查状态。虚拟机与多种运行环境并存时值得评估，单一集群应先明确为何需要第二个注册中心。
