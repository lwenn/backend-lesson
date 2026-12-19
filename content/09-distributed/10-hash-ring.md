---
id: hash-ring
title: 一致性哈希与热点迁移
summary: 通过真实有序哈希环 Go 程序对比普通取模的迁移率，并掌握虚拟节点与热点 Key 拆分策略。
---

## 一致性哈希环与虚拟节点

如果缓存集群有 3 台 Redis 节点，直接用 `hash(key) % 3` 分片，一旦扩容成 4 台（`hash(key) % 4`），几乎 **75% 的缓存键路由都会改变**，瞬间引发大面积缓存穿透打垮数据库。

**一致性哈希（Consistent Hashing）** 把节点和缓存键映射到同一个 `0 ~ 2^32 - 1` 的闭合圆环上：每个键顺时针寻找遇到的第一个节点归属。为了避免节点太少时在环上分布不均，每个物理节点会衍生出几十到上百个**虚拟节点（Virtual Nodes）**分散在环上：

```text 一致性哈希环示意图（含虚拟节点）
                    0 / 2^32
               ┌───[A#1]───────┐
          [C#2]                 [B#1]
           │                      │
      ◀──(键 k1 顺时针命中 B#1)   │
           │                      ▼
          [A#2]               (新扩容 D#1 插入此处：只接管 B#1 到 D#1 之间一小段键！)
               └───[B#2]──[C#1]───┘
```

加入新节点 `D` 时，只有顺时针落在 `D` 及其虚拟节点前驱区间内的那部分键会迁移到 `D`，理想状态下 3 扩 4 仅迁移约 `1/4 = 25%` 的键，其余 75% 缓存完全不受影响。

## 动手验证：对比取模与虚拟节点哈希环迁移率

下面编写一个完整的 Go 程序，分别计算 `10,000` 个键从 3 节点扩容到 4 节点时，普通取模与带 100 个虚拟节点的有序哈希环各自的迁移比例。保存为 `main.go`，在独立目录执行 `go run main.go`（Go 1.23+）：

```go main.go
package main

import (
	"crypto/sha1"
	"encoding/binary"
	"fmt"
	"sort"
	"strconv"
)

type vnode struct {
	hash uint32
	node string
}

type Ring struct {
	replicas int
	ring     []vnode
}

func hash32(s string) uint32 {
	sum := sha1.Sum([]byte(s))
	return binary.BigEndian.Uint32(sum[:4])
}

func NewRing(nodes []string, replicas int) *Ring {
	r := &Ring{replicas: replicas}
	for _, n := range nodes {
		for i := 0; i < replicas; i++ {
			r.ring = append(r.ring, vnode{
				hash: hash32(n + "#" + strconv.Itoa(i)),
				node: n,
			})
		}
	}
	sort.Slice(r.ring, func(i, j int) bool {
		return r.ring[i].hash < r.ring[j].hash
	})
	return r
}

func (r *Ring) Get(key string) string {
	h := hash32(key)
	// 二分查找顺时针第一个 >= h 的虚拟节点；若超出末尾则绕回索引 0
	idx := sort.Search(len(r.ring), func(i int) bool {
		return r.ring[i].hash >= h
	})
	if idx == len(r.ring) {
		idx = 0
	}
	return r.ring[idx].node
}

func main() {
	const total = 10000
	modMoved := 0
	for i := 0; i < total; i++ {
		if i%3 != i%4 {
			modMoved++
		}
	}

	r3 := NewRing([]string{"node-A", "node-B", "node-C"}, 100)
	r4 := NewRing([]string{"node-A", "node-B", "node-C", "node-D"}, 100)
	ringMoved := 0
	for i := 0; i < total; i++ {
		k := "ticket:event:" + strconv.Itoa(i)
		if r3.Get(k) != r4.Get(k) {
			ringMoved++
		}
	}

	fmt.Printf("普通取模迁移: %d/%d (%.1f%%)\n", modMoved, total, float64(modMoved)*100/total)
	fmt.Printf("虚拟节点环迁移: %d/%d (%.1f%%)\n", ringMoved, total, float64(ringMoved)*100/total)
}
```

运行后可以看到：普通取模迁移了 `75.0%` 的键，而带 100 个虚拟节点的一致性哈希环通常只迁移约 `25%` 左右。同时注意，**一致性哈希环本身和虚拟节点都拆不散单个超级热点 Key**（例如全网都在抢周杰伦演唱会 `event:999`，所有流量无论怎么哈希依然只打在某一台节点上）。

解决超级热点 Key 通常有两种手段：
- **多副本分片键拆分**：把热点键拆成带随机后缀的多份副本（如 `event:999:0` 到 `event:999:7`），写入时同步更新 8 份，读取时随机挑选一个后缀把流量打散到多台缓存节点。
- **进程内本地短缓存**：对于只读热点场次详情，直接在 API 实例内存里缓存 1~3 秒，配合 [SingleFlight](#library/singleflight) 合并回源请求，根本不让海量重复读打到 Redis。

## 独立练习

1. 如果把程序里的 `replicas` 从 `100` 改成 `1`（退化成无虚拟节点的环），重新运行观察迁移比例和各节点负载会出现什么变化？
2. 即使迁移率降到了 25%，如果扩缩容期间不同 API 实例看到的节点列表短暂不一致，业务正确性（比如扣库存）能依赖缓存分片吗？

## 参考解答

1. `replicas = 1` 时，3 个物理节点在 32 位环上的间距极不均匀，扩容后新增节点迁移比例可能大幅偏离 25%（有时甚至几乎抢走相邻节点全部流量或几乎分不到键）。
2. 不能。扩缩容或节点心跳失联切换期间，不同客户端对环的视图会短暂分歧，缓存层只能充当加速查询的「旁路加速层」，交易正确性与库存扣减必须由数据库主库或具备强一致路由/租约的存储层兜底。

## 官方参考

- [CMU 讲义 · Amazon Dynamo 一致性哈希论文（PDF）](https://www.cs.cmu.edu/~dga/15-744/S07/papers/dynamo.pdf)
- [Go 标准库 · sort.Search 二分查找文档](https://pkg.go.dev/sort#Search)
