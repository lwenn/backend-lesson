---
name: pprof
category: 测试与可观测性
level: 必修
summary: 对 Go 程序进行 CPU 和内存采样。
repo: https://github.com/google/pprof
docs: https://pkg.go.dev/runtime/pprof
related:
- profiles
- benchmark
- '9.3'
---

## 在 GoTicket 中的职责

先固定流量和输入再采样。top 里 flat 表示当前函数的直接开销，cum 包含下游路径。高累计开销可能只是入口汇总，需要继续查看调用栈。

## 引入与验证

随 Go 工具链提供。

```sh
go doc runtime/pprof
```

## 接入片段

```go
// 独立压测程序中导入 os 和 runtime/pprof
f,err:=os.Create("cpu.out")
if err!=nil{return err}
defer f.Close()
if err=pprof.StartCPUProfile(f);err!=nil{return err}
defer pprof.StopCPUProfile()
runLocalBenchmark()
return nil
```

CPU 采样记录进程在使用处理器时经常出现的调用栈。停止采样并关闭文件后，运行 `go tool pprof -top cpu.out`。flat 看函数自身占用，cum 还包括它调用的函数。若接口耗时一秒而样本很少，可能大部分时间在等待数据库或网络，需结合调用链判断。

## 选型与排错

短程序可能没有足够样本；锁等待和网络阻塞改查阻塞画像与 Trace。不要把调试端点暴露到公网。
