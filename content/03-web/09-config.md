---
id: config
title: 配置加载与启动校验
summary: 同一个编译好的二进制镜像如何在本地、测试和生产环境间切换？在监听端口前一次性解析并校验全部配置。
---

## 一次解析再注入（Fail-Fast）

不要在业务包里随处写 `os.Getenv("DB_TIMEOUT")`，否则一处按秒解析、另一处按毫秒解析，或者漏设了环境变量要等到线上第一个请求打进来才报错。工程上遵循 **12-Factor 配置原则**：
1. **统一覆盖优先级**：命令行参数 > 环境变量 > 配置文件 > 代码默认值；
2. **启动时一次性解析为强类型结构体 `Config`**，再通过构造函数注入给各层；
3. **启动即失败（Fail-Fast）**：在启动监听之前校验所有必需字段和范围（如数据库 DSN 非空、超时时间必须 `> 0`），有错立刻打印脱敏原因并退出，绝不静默回退到意外的零值；
4. **密钥不进日志，不进代码仓库**。

## 动手验证

保存为 `main.go`，在独立目录执行。下面的完整示例演示了读取 `GOTICKET_ADDR` 和 `GOTICKET_READ_TIMEOUT` 环境变量、解析时长以及跨字段校验：

```go main.go
package main

import (
	"errors"
	"fmt"
	"log"
	"os"
	"time"
)

type Config struct {
	Addr        string
	ReadTimeout time.Duration
	DatabaseDSN string
}

func LoadConfig() (Config, error) {
	cfg := Config{
		Addr:        envOr("GOTICKET_ADDR", "127.0.0.1:8080"),
		DatabaseDSN: os.Getenv("GOTICKET_DSN"),
	}
	rawTimeout := envOr("GOTICKET_READ_TIMEOUT", "5s")
	d, err := time.ParseDuration(rawTimeout)
	if err != nil {
		return Config{}, fmt.Errorf("invalid GOTICKET_READ_TIMEOUT %q: %w", rawTimeout, err)
	}
	cfg.ReadTimeout = d
	return cfg, cfg.Validate()
}

func (c Config) Validate() error {
	if c.Addr == "" {
		return errors.New("addr is required")
	}
	if c.ReadTimeout <= 0 {
		return fmt.Errorf("read_timeout must be positive, got %v", c.ReadTimeout)
	}
	if c.DatabaseDSN == "" {
		return errors.New("GOTICKET_DSN is required")
	}
	return nil
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func main() {
	cfg, err := LoadConfig()
	if err != nil {
		log.Fatalf("startup config error: %v", err)
	}
	// 打印有效配置时注意绝不直接输出含密码的 DatabaseDSN
	fmt.Printf("loaded addr=%s read_timeout=%s\n", cfg.Addr, cfg.ReadTimeout)
}
```

分别用错误超时（如 `GOTICKET_READ_TIMEOUT=500 GOTICKET_DSN=postgres://... go run main.go`）和正确配置测试，观察 `"500"` 因缺少单位、`"0s"` 因不大于零而被启动校验直接拦截。

## 独立练习

如果运维把超时环境变量误填成没有单位的 `500`，程序该静默采用默认值 `5s` 继续启动吗？如果需要支持运行期配置热更新，如何避免线程读到“一半旧值、一半新值”？

## 参考解答

不应该静默回退默认值。缺省（未设置）可使用默认值，但显式填错必须立刻报错拒绝启动，否则隐患会被掩盖（例如把超时错设成 0 可能导致网络库无限期挂起）。运行期热更新应先完整解析并校验整份新 `Config` 快照，再通过原子指针或读写锁一次性替换引用；而像数据库连接池这类有状态资源仍需按连接生命周期单独迁移。

## 官方参考

- [Go · time.ParseDuration 文档](https://pkg.go.dev/time#ParseDuration)
- [Twelve-Factor App · 在环境中存储配置](https://12factor.net/config)
