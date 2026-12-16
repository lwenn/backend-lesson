---
name: robfig/cron
category: 消息与任务
level: 必修
summary: 安排周期核对与超期扫描任务。
repo: https://github.com/robfig/cron
docs: https://pkg.go.dev/github.com/robfig/cron/v3
related:
- '5.2'
- delayed-tasks
---

## 在 GoTicket 中的职责

默认解析分钟、小时、日、月、周五个字段。明确时区，任务可能重叠时配置 SkipIfStillRunning 或按业务批次去重。进程内调度不协调其他副本。

## 引入与验证

在独立的 Go 练习模块中执行。将验证过的依赖版本写入 go.mod 和 go.sum。

```sh
go get github.com/robfig/cron/v3
go doc github.com/robfig/cron/v3
```

## 最小示例

保存为 `main.go`，执行 `go run main.go`。

```go main.go
package main

import (
	"fmt"
	"github.com/robfig/cron/v3"
	"time"
)

func main() {
	s, e := cron.ParseStandard("*/5 * * * *")
	if e != nil {
		panic(e)
	}
	fmt.Println(s.Next(time.Date(2026, 1, 1, 12, 3, 0, 0, time.UTC)))
}
```

标准五段表达式从分钟开始读，第一段要求分钟数能被 5 整除。以 UTC 12:03 为起点，下次是 12:05，再对这个结果调用 Next 会得到 12:10。这里只做时间计算。若三个副本各自启动调度器，同一时刻可能产生三次扫描，要让重复处理同一订单也只释放一次库存。

## 选型与排错

长期任务或需要跨实例执行记录时评估 Kubernetes CronJob，仍需幂等。
