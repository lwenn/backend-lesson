---
name: OpenTelemetry
category: 测试与可观测性
level: 必修
summary: 统一在进程内创建跨度和传递观测上下文。
repo: https://github.com/open-telemetry/opentelemetry-go
docs: https://pkg.go.dev/go.opentelemetry.io/otel
related:
- otel
- collector
- trace-async
---

## 在 GoTicket 中的职责

启动阶段配置 SDK、资源、导出器和采样策略。业务代码通过 API 获取 Tracer，使用 Start 返回的新上下文调用下一层，在退出时结束跨度并刷新导出器。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get go.opentelemetry.io/otel
go doc go.opentelemetry.io/otel
```

## 接入片段

```go
// 已配置全局 TracerProvider，codes 为 otel/codes
ctx,span:=otel.Tracer("ticket/repo").Start(ctx,"reserve")
defer span.End()
err:=reserve(ctx)
if err!=nil{span.RecordError(err);span.SetStatus(codes.Error,"reserve failed")}
return err
```

Start 返回的 ctx 包含当前跨度。将它传给 reserve 后，内部创建的数据库跨度才能找到父级。若仍然传旧上下文，两个操作在时间线上可能变成并列关系。RecordError 留下具体异常事件，SetStatus 标记这段工作失败，最后由 End 确定结束时间。

## 选型与排错

仅安装 API 可能没有实际导出。比较采样决策、Collector 接收量和导出量。RecordError 与状态设置有不同职责，避免把原始敏感业务参数放入属性。
