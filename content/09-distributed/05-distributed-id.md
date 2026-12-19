---
id: distributed-id
title: 分布式 ID 与时钟回退
summary: 对比五种分布式唯一 ID 方案，掌握 Snowflake 位结构与 RFC 9562 UUIDv7，并编写并发安全且处理时钟回拨的 Go 生成器。
---

## 五种主流分布式 ID 方案对比

单机时代靠数据库自增主键 `BIGSERIAL` 就够了；一旦订单表要分库分表，或者多个无状态 API 实例需要在落库前提前生成全局订单号，就必须引入分布式 ID 方案：

| 方案 | 长度与类型 | 趋势递增 | 中心依赖 | 核心优缺点与适用场景 |
| --- | --- | --- | --- | --- |
| 数据库自增/步长 | 64-bit 整型 | 强递增 | 数据库 | 实现简单，但跨库扩容难、暴露业务单量 |
| 号段模式（Leaf-Segment） | 64-bit 整型 | 严格局部递增 | DB 批量发号 | 内存缓存一段号（如 1000 个），抗 DB 抖动极强 |
| UUIDv4 | 128-bit 字符串 | 完全随机 | 无 | 零协调成本，但随机写入导致 B+ 树页分裂严重 |
| **UUIDv7（RFC 9562）** | 128-bit 字符串 | **毫秒趋势递增** | 无 | 前 48 位为 Unix 毫秒时间戳 + 74 位随机数，兼具无中心协调与数据库索引友好 |
| **Snowflake（雪花算法）** | 64-bit 整型 | **毫秒趋势递增** | 仅分配节点号 | 存储紧凑、性能极高，但强依赖本机毫秒时钟与唯一 `nodeID` |

其中 **UUIDv7** 是 2024 年由 IETF RFC 9562 正式标准化的新一代 UUID：它把 48 位毫秒时间戳放在高位，低位保留高精度随机数（或同毫秒单调递增计数），彻底解决了传统 UUIDv4 插入 PostgreSQL / MySQL InnoDB 时随机索引写放大的顽疾。而对存储体积敏感的 64 位整型主键场景，**Snowflake** 仍是主力。

## 64-bit Snowflake 位结构

经典 Snowflake 把 64 位有符号整型按时间、机器与毫秒内并发拆成四段（最高位固定为 `0` 保证结果为正数）：

```text 64-bit Snowflake 位布局
  ┌───┬─────────────────────────────────────────┬────────────┬──────────────┐
  │ 0 │         41-bit 毫秒级时间差             │ 10-bit 节点│ 12-bit 序列  │
  └───┴─────────────────────────────────────────┴────────────┴──────────────┘
  1bit              可用约 69 年                   最多 1024   每毫秒最多 4096
```

设计时必须守住三条红线：**同一时刻绝不能有两个存活进程共用同一个 `nodeID`**；同毫秒超过 4096 个请求时必须阻塞到下一毫秒，不能直接回绕；机器 NTP 校时发生时钟回拨时必须拒绝或有限等待，绝不能直接倒退生成重复号。

## 动手验证：并发安全的 Snowflake 生成器

下面实现一个并发安全（`sync.Mutex`）、支持序列耗尽自旋等待下一毫秒、且明确处理时钟回拨的 Go 生成器。保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）：

```go main.go
package main

import (
	"errors"
	"fmt"
	"sync"
	"time"
)

const (
	customEpoch int64 = 1704067200000 // 2024-01-01T00:00:00Z 毫秒起点
	nodeBits    uint8 = 10
	seqBits     uint8 = 12
	maxNodeID   int64 = (1 << nodeBits) - 1
	maxSeq      int64 = (1 << seqBits) - 1
)

type Generator struct {
	mu      sync.Mutex
	nodeID  int64
	lastMS  int64
	seq     int64
}

func NewGenerator(nodeID int64) (*Generator, error) {
	if nodeID < 0 || nodeID > maxNodeID {
		return nil, fmt.Errorf("nodeID %d out of range [0,%d]", nodeID, maxNodeID)
	}
	return &Generator{nodeID: nodeID}, nil
}

func (g *Generator) NextID() (int64, error) {
	g.mu.Lock()
	defer g.mu.Unlock()

	now := time.Now().UnixMilli()
	if now < g.lastMS {
		diff := g.lastMS - now
		// 微小回拨（<= 5ms）等待时钟追平；大幅回拨直接报错拒绝，防止生成重复 ID
		if diff > 5 {
			return 0, errors.New("clock moved backwards significantly")
		}
		for now <= g.lastMS {
			time.Sleep(time.Millisecond)
			now = time.Now().UnixMilli()
		}
	}

	if now == g.lastMS {
		g.seq = (g.seq + 1) & maxSeq
		if g.seq == 0 {
			// 同毫秒 4096 个序列号耗尽，自旋等到下一毫秒
			for now <= g.lastMS {
				now = time.Now().UnixMilli()
			}
		}
	} else {
		g.seq = 0
	}

	g.lastMS = now
	return ((now - customEpoch) << (nodeBits + seqBits)) | (g.nodeID << seqBits) | g.seq, nil
}

func main() {
	gen, err := NewGenerator(7)
	if err != nil {
		panic(err)
	}
	for i := 0; i < 3; i++ {
		id, err := gen.NextID()
		if err != nil {
			panic(err)
		}
		fmt.Printf("id=%d node=%d seq=%d\n", id, (id>>seqBits)&maxNodeID, id&maxSeq)
	}
}
```

需要注意：哪怕 ID 生成器做到了全局趋势递增，**订单号的分配时刻依然不等于数据库事务的提交时刻**（例如号码 A 先生成，但因为网络抖动比号码 B 晚提交 20ms）。所以业务逻辑绝对不能只用订单号大小替代交易发生的真实顺序。

## 独立练习

如果一台机器的 `nodeID` 占 10 位、毫秒内序列号占 12 位，当单机在同一毫秒收到第 4097 个生成请求时代码会怎么处理？如果进程重启期间宿主机的系统时钟被 NTP 往回调了 30 秒，又该如何兜底？

## 参考解答

第 4097 个请求时序列号自增掩码后变为 `0`，代码会进入循环等待直到系统时钟跳入下一毫秒再重新从 `seq = 0` 分配，避免同毫秒覆盖冲突。如果发生 30 秒这种大幅时钟回拨，短时间等待已不现实，除直接报错拒绝让负载均衡把流量切往健康节点外，生产中还可配合把最后分配的时间戳持久化、启用备用 `nodeID` 池，或在数据库层面保留 `PRIMARY KEY` / `UNIQUE` 约束作最后防线。

## 官方参考

- [IETF RFC 9562 · UUIDv7 与新版 UUID 规范](https://www.rfc-editor.org/rfc/rfc9562)
