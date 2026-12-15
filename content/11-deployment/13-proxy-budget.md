---
id: proxy-budget
title: 反向代理超时与流式响应
summary: 订单受理正常，SSE 通知却每隔一分钟批量到达。
---

## 区分代理缓冲与业务等待

代理可先收集上游数据再发给客户端。逐条推送需要应用 Flush、代理及时转发以及足够的空闲间隔。proxy_read_timeout 衡量两次读取之间的等待。

## 动手验证

```nginx
location /events {
    proxy_pass http://ticket_api;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_read_timeout 45s;
}
```

## 独立练习

在测试环境分别直连上游和经过代理执行 curl -N，比较每条事件的发送与到达时刻。45 秒内无订单时如何维持连接？

## 参考解答

每隔较短时间发送 SSE 注释心跳并 Flush。直连及时而代理延迟时检查缓冲、压缩和更外层网关。仍要处理断线重连，不能靠心跳保证消息不丢。

## 官方参考

- [nginx.org](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)
