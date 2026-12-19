import { createContext, memo, useContext, useId, type ReactNode } from 'react'

interface DiagramProps {
  name: string
  caption?: string
}

const DiagramIdContext = createContext('dg')

function Frame({
  width,
  height,
  title,
  children,
}: {
  width: number
  height: number
  title: string
  children: ReactNode
}) {
  const uid = useId().replace(/:/g, '')
  return (
    <DiagramIdContext.Provider value={uid}>
      <svg
        className="diagram-svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={title}
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <marker
            id={`${uid}-arrow`}
            viewBox="0 0 10 10"
            refX="8.5"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--dg-arrow)" />
          </marker>
          <marker
            id={`${uid}-arrow-accent`}
            viewBox="0 0 10 10"
            refX="8.5"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--accent)" />
          </marker>
          <marker
            id={`${uid}-arrow-warn`}
            viewBox="0 0 10 10"
            refX="8.5"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--dg-coral-bd)" />
          </marker>
        </defs>
        {children}
      </svg>
    </DiagramIdContext.Provider>
  )
}

type Tone = 'neutral' | 'teal' | 'blue' | 'orange' | 'purple' | 'coral' | 'green'

function Box({
  x,
  y,
  w,
  h,
  tone = 'neutral',
  rx = 10,
  dashed = false,
  title,
  sub,
  sub2,
  badge,
}: {
  x: number
  y: number
  w: number
  h: number
  tone?: Tone
  rx?: number
  dashed?: boolean
  title?: string
  sub?: string
  sub2?: string
  badge?: string
}) {
  const cx = x + w / 2
  const hasSub = Boolean(sub)
  const hasSub2 = Boolean(sub2)
  const titleY = badge
    ? y + (hasSub ? 39 : h / 2 + 8)
    : hasSub2
      ? y + h / 2 - 14
      : hasSub
        ? y + h / 2 - 7
        : y + h / 2 + 5
  return (
    <g className={`dg-box dg-${tone}`}>
      <rect x={x} y={y} width={w} height={h} rx={rx} strokeDasharray={dashed ? '5 4' : undefined} />
      {badge && (
        <g>
          <rect
            className="dg-badge"
            x={x + 10}
            y={y + 8}
            width={badge.length * 11 + 14}
            height={19}
            rx={6}
          />
          <text className="dg-badge-text" x={x + 17} y={y + 21}>
            {badge}
          </text>
        </g>
      )}
      {title && (
        <text className="dg-title" x={cx} y={titleY} textAnchor="middle">
          {title}
        </text>
      )}
      {sub && (
        <text className="dg-sub" x={cx} y={titleY + 19} textAnchor="middle">
          {sub}
        </text>
      )}
      {sub2 && (
        <text className="dg-sub" x={cx} y={titleY + 36} textAnchor="middle">
          {sub2}
        </text>
      )}
    </g>
  )
}

function Arrow({
  d,
  label,
  lx,
  ly,
  accent,
  warn,
  dashed,
}: {
  d: string
  label?: string
  lx?: number
  ly?: number
  accent?: boolean
  warn?: boolean
  dashed?: boolean
}) {
  const uid = useContext(DiagramIdContext)
  const marker = warn
    ? `url(#${uid}-arrow-warn)`
    : accent
      ? `url(#${uid}-arrow-accent)`
      : `url(#${uid}-arrow)`
  const cls = warn ? 'dg-line dg-line-warn' : accent ? 'dg-line dg-line-accent' : 'dg-line'
  return (
    <g>
      <path d={d} className={cls} strokeDasharray={dashed ? '5 4' : undefined} markerEnd={marker} />
      {label && lx !== undefined && ly !== undefined && (
        <text className={warn ? 'dg-label dg-label-warn' : 'dg-label'} x={lx} y={ly} textAnchor="middle">
          {label}
        </text>
      )}
    </g>
  )
}

function EvolutionRoadmapDiagram() {
  return (
    <Frame width={880} height={356} title="数据库高并发演进决策路径">
      {/* Phase lane backgrounds */}
      <rect className="dg-lane dg-lane-teal" x={14} y={14} width={546} height={148} rx={14} />
      <text className="dg-lane-label" x={28} y={36}>
        低改造成本 · 基础设施主导（先榨干单机与外围，尽量晚拆）
      </text>

      <rect className="dg-lane dg-lane-orange" x={14} y={184} width={546} height={156} rx={14} />
      <text className="dg-lane-label" x={28} y={206}>
        业务侵入重构 · 拆分突破单主写入极限
      </text>

      <rect className="dg-lane dg-lane-purple" x={622} y={14} width={244} height={326} rx={14} />
      <text className="dg-lane-label" x={638} y={36}>
        回归基础设施 · 云原生与分布
      </text>

      {/* Row 1: Stage 1 -> Buffering -> Stage 2 */}
      <Box
        x={28}
        y={52}
        w={150}
        h={94}
        tone="teal"
        badge="阶段一"
        title="单实例压榨"
        sub="索引 / SQL / 连接池"
        sub2="QPS 数千 · 硬件升配"
      />
      <Arrow d="M 178 99 L 210 99" accent />
      <Box
        x={212}
        y={52}
        w={154}
        h={94}
        tone="green"
        badge="外围缓冲"
        title="缓存 + MQ 削峰"
        sub="Redis 抗读 / MQ 写削峰"
        sub2="读 QPS 数万~数十万"
      />
      <Arrow d="M 366 99 L 398 99" accent />
      <Box
        x={400}
        y={52}
        w={146}
        h={94}
        tone="blue"
        badge="阶段二"
        title="读写分离 + HA"
        sub="一主多从 / Multi-AZ"
        sub2="解决长尾读与容灾"
      />

      {/* Connector down from Stage 2 to Stage 3 */}
      <Arrow
        d="M 473 146 L 473 168 L 138 168 L 138 222"
        label="单主写 TPS 触顶 / 业务抢占 I/O"
        lx={305}
        ly={162}
        warn
      />

      {/* Row 2: Stage 3 -> Stage 4 */}
      <Box
        x={28}
        y={224}
        w={220}
        h={98}
        tone="orange"
        badge="阶段三"
        title="垂直分表 / 垂直分库"
        sub="冷热字段分离 · 按业务域解耦"
        sub2="写 TPS 数万 · 去跨库 JOIN"
      />
      <Arrow d="M 248 273 L 324 273" label="单表破极限" lx={286} ly={262} warn />
      <Box
        x={326}
        y={224}
        w={220}
        h={98}
        tone="coral"
        badge="阶段四"
        title="水平分库分表"
        sub="分片键 / 基因法 / 虚拟槽位"
        sub2="亿级单表 · CQRS 异构读"
      />

      {/* Connectors into Stage 5 */}
      <Arrow d="M 546 99 L 634 99" label="弹性 / 延迟" lx={590} ly={88} accent />
      <Arrow d="M 546 273 L 634 273" label="透明分布" lx={590} ly={262} accent />

      {/* Stage 5 boxes */}
      <Box
        x={636}
        y={52}
        w={214}
        h={112}
        tone="blue"
        badge="阶段五·上"
        title="云原生存算分离"
        sub="Aurora / PolarDB / TDSQL-C"
        sub2="共享存储 · 日志即数据库 · 亚毫秒"
      />
      <Box
        x={636}
        y={210}
        w={214}
        h={112}
        tone="purple"
        badge="阶段五·下"
        title="原生分布式 NewSQL"
        sub="TiDB / OceanBase / Cockroach"
        sub2="Multi-Raft 自动分片 · 线性写扩展"
      />
    </Frame>
  )
}

function BufferingPipelineDiagram() {
  return (
    <Frame width={840} height={272} title="前置缓存抗读与消息队列异步写削峰">
      {/* Top lane: Read Path */}
      <rect className="dg-lane dg-lane-teal" x={14} y={14} width={812} height={112} rx={14} />
      <text className="dg-lane-label" x={28} y={35}>
        读链路：前置缓存拦截 90%+ 热点查询
      </text>
      <Box x={28} y={48} w={132} h={64} tone="neutral" title="高频读请求" sub="数万~数十万 QPS" />
      <Arrow d="M 160 80 L 204 80" accent />
      <Box
        x={206}
        y={48}
        w={164}
        h={64}
        tone="teal"
        title="L1 本地 + Redis"
        sub="Cache-Aside 命中返回"
      />
      <Arrow d="M 370 80 L 456 80" label="仅 <10% Miss" lx={413} ly={72} accent />
      <Box x={458} y={48} w={146} h={64} tone="blue" title="Singleflight / 限流" sub="合并并发回源" />
      <Arrow d="M 604 80 L 648 80" />
      <Box x={650} y={48} w={158} h={64} tone="orange" title="关系型数据库" sub="保持低 CPU 安全水位" />

      {/* Bottom lane: Write Path */}
      <rect className="dg-lane dg-lane-orange" x={14} y={144} width={812} height={114} rx={14} />
      <text className="dg-lane-label" x={28} y={165}>
        写链路：MQ 异步削峰填谷，拉平瞬时写洪峰
      </text>
      <Box x={28} y={178} w={132} h={66} tone="coral" title="突发写洪峰" sub="瞬时 50,000 写/秒" />
      <Arrow d="M 160 211 L 204 211" warn />
      <Box
        x={206}
        y={178}
        w={164}
        h={66}
        tone="purple"
        title="Kafka / RocketMQ"
        sub="顺序持久化 · 缓冲突发"
      />
      <Arrow d="M 370 211 L 456 211" label="按水位匀速拉取" lx={413} ly={203} accent />
      <Box x={458} y={178} w={146} h={66} tone="green" title="消费者批量聚合" sub="Batch 500 行/次" />
      <Arrow d="M 604 211 L 648 211" accent />
      <Box x={650} y={178} w={158} h={66} tone="orange" title="关系型数据库" sub="平稳 3,000 TPS 落库" />
    </Frame>
  )
}

function CacheDefenseLayersDiagram() {
  return (
    <Frame width={840} height={316} title="缓存层三道异常防线（防穿透、防击穿、防雪崩）">
      {/* Left: Request types */}
      <Box x={18} y={24} w={148} h={72} tone="coral" title="恶意 / 不存在 ID" sub="缓存穿透风险" />
      <Box x={18} y={122} w={148} h={72} tone="orange" title="单热点 Key 过期" sub="缓存击穿风险" />
      <Box x={18} y={220} w={148} h={72} tone="purple" title="集中过期 / 宕机" sub="缓存雪崩风险" />

      <Arrow d="M 166 60 L 210 60" warn />
      <Arrow d="M 166 158 L 210 158" warn />
      <Arrow d="M 166 256 L 210 256" warn />

      {/* Middle: Three defense shields */}
      <Box
        x={212}
        y={24}
        w={246}
        h={72}
        tone="teal"
        title="第一防线：入口校验 + 存在性过滤"
        sub="合法性校验 · 布隆/布谷鸟过滤器 · 空值短 TTL"
      />
      <Box
        x={212}
        y={122}
        w={246}
        h={72}
        tone="blue"
        title="第二防线：并发合并与异步重建"
        sub="Singleflight + 互斥锁 Double Check / 逻辑过期"
      />
      <Box
        x={212}
        y={220}
        w={246}
        h={72}
        tone="green"
        title="第三防线：打散过期 + 多级兜底"
        sub="随机 TTL · L1 本地缓存 + Redis 高可用集群"
      />

      {/* Converge into final guard -> DB */}
      <Arrow d="M 458 60 L 484 60 L 484 158 L 502 158" accent />
      <Arrow d="M 458 158 L 502 158" accent />
      <Arrow d="M 458 256 L 484 256 L 484 158 L 502 158" accent />

      <Box
        x={504}
        y={104}
        w={136}
        h={108}
        tone="orange"
        title="最后防线"
        sub="并发信号量限流"
        sub2="熔断与静态降级"
      />
      <Arrow d="M 640 158 L 706 158" label="安全流量" lx={673} ly={148} accent />
      <Box
        x={708}
        y={104}
        w={114}
        h={108}
        tone="neutral"
        title="关系型 DB"
        sub="守住连接池"
        sub2="与核心交易"
      />
    </Frame>
  )
}

function CdcCacheInvalidationDiagram() {
  return (
    <Frame width={860} height={268} title="基于 CDC / Binlog + MQ 的异步删缓存一致性链路">
      {/* Main write + async invalidation flow */}
      <Box
        x={18}
        y={32}
        w={124}
        h={74}
        tone="neutral"
        title="业务写服务"
        sub="只关注更新 DB"
        sub2="零缓存代码耦合"
      />
      <Arrow d="M 142 69 L 204 69" label="1. 写库" lx={173} ly={59} accent />
      <Box x={206} y={32} w={132} h={74} tone="orange" title="主库 MySQL" sub="事务提交写 Binlog" />
      <Arrow d="M 338 69 L 396 69" label="2. 拉取" lx={367} ly={59} accent />
      <Box x={398} y={32} w={138} h={74} tone="blue" title="Canal / Debezium" sub="伪装从库订阅变更" />
      <Arrow d="M 536 69 L 594 69" label="3. 投递" lx={565} ly={59} accent />
      <Box x={596} y={32} w={124} h={74} tone="purple" title="MQ 队列" sub="持久化 · 阶梯重试" />
      <Arrow d="M 720 69 L 748 69 L 748 154" accent />

      {/* Bottom row: Consumer + Redis + Warning */}
      <Box
        x={654}
        y={156}
        w={188}
        h={80}
        tone="teal"
        title="4. 删缓存消费服务"
        sub="执行 Redis DEL（幂等）"
        sub2="失败靠 ACK 自动重试"
      />
      <Arrow d="M 654 196 L 574 196" label="DEL key" lx={614} ly={186} accent />
      <Box
        x={424}
        y={156}
        w={148}
        h={80}
        tone="coral"
        title="Redis 缓存"
        sub="旧值清除"
        sub2="下次读懒加载回填"
      />

      {/* Replica lag warning box */}
      <Box
        x={18}
        y={156}
        w={356}
        h={80}
        tone="neutral"
        dashed
        title="读写分离叠加防坑：主从延迟旧值回填"
        sub="若 DEL 早于只读从库追平，回源读从库会把旧值写回 Redis"
        sub2="解法：缓存 Miss 回源强制走主库，或延迟消费至位点追平"
      />
      <Arrow d="M 374 196 L 422 196" dashed warn />
    </Frame>
  )
}

function MultiAzHaTopologyDiagram() {
  return (
    <Frame width={840} height={338} title="多可用区（Multi-AZ）一主多从、就近读与防脑裂容灾拓扑">
      {/* Top Proxy Layer */}
      <Box
        x={220}
        y={16}
        w={400}
        h={58}
        tone="teal"
        title="无状态读写分离代理层（Proxy 集群）"
        sub="自动路由写主/就近读 · 延迟摘除 · 切主连接保持（Connection Holding）"
      />

      {/* Three AZ containers */}
      <rect className="dg-lane dg-lane-blue" x={18} y={110} width={258} height={212} rx={14} />
      <text className="dg-lane-label" x={32} y={132}>
        可用区 AZ-A（主区）
      </text>

      <rect className="dg-lane dg-lane-teal" x={294} y={110} width={258} height={212} rx={14} />
      <text className="dg-lane-label" x={308} y={132}>
        可用区 AZ-B（容灾备区）
      </text>

      <rect className="dg-lane dg-lane-purple" x={570} y={110} width={252} height={212} rx={14} />
      <text className="dg-lane-label" x={584} y={132}>
        可用区 AZ-C（独立仲裁区）
      </text>

      {/* Nodes inside AZ-A */}
      <Box
        x={34}
        y={148}
        w={226}
        h={66}
        tone="orange"
        title="主库 Primary (RW)"
        sub="承接全部写入 + 强一致读"
      />
      <Box
        x={34}
        y={236}
        w={226}
        h={68}
        tone="blue"
        title="同区只读实例 (RO-A)"
        sub="WRITESET 并行回放 · 本区就近读"
      />

      {/* Nodes inside AZ-B */}
      <Box
        x={310}
        y={148}
        w={226}
        h={66}
        tone="green"
        title="热备库 Standby (候选主)"
        sub="半同步 AFTER_SYNC / 共识副本"
      />
      <Box
        x={310}
        y={236}
        w={226}
        h={68}
        tone="teal"
        title="同区只读实例 (RO-B)"
        sub="承接 AZ-B 应用本地读流量"
      />

      {/* Nodes inside AZ-C */}
      <Box
        x={586}
        y={148}
        w={220}
        h={66}
        tone="purple"
        title="高可用管控 / 仲裁节点"
        sub="Orchestrator / Witness 多数派"
      />
      <Box
        x={586}
        y={236}
        w={220}
        h={68}
        tone="coral"
        dashed
        title="Fencing 旧主隔离防脑裂"
        sub="super_read_only + STONITH + Term"
      />

      {/* Arrows */}
      <Arrow d="M 320 74 L 147 146" label="写 / 强一致读" lx={206} ly={98} accent />
      <Arrow d="M 460 74 L 423 108 L 423 146" label="切主目标" lx={472} ly={98} dashed />
      <Arrow d="M 147 214 L 147 234" />
      <Arrow d="M 260 181 L 308 181" label="跨 AZ" lx={284} ly={172} accent />
      <Arrow d="M 423 214 L 423 234" />
      <Arrow d="M 586 181 L 538 181" label="心跳" lx={562} ly={172} dashed />
      <Arrow d="M 696 214 L 696 234" warn />
    </Frame>
  )
}

function GtidSessionConsistencyDiagram() {
  return (
    <Frame width={880} height={248} title="基于 GTID / LSN 水位的因果一致读（Read-Your-Writes）流程">
      <Box x={18} y={34} w={116} h={64} tone="neutral" title="1. 客户端写入" sub="提交订单事务" />
      <Arrow d="M 134 66 L 172 66" accent />
      <Box x={174} y={34} w={138} h={64} tone="orange" title="2. 主库提交" sub="生成 GTID = 1024" />
      <Arrow d="M 312 66 L 378 66" label="记录水位" lx={345} ly={56} accent />
      <Box
        x={380}
        y={34}
        w={156}
        h={64}
        tone="teal"
        title="3. 代理记录会话 GTID"
        sub="后续读请求附带 1024"
      />
      <Arrow d="M 536 66 L 602 66" label="路由从库" lx={569} ly={56} />
      <Box
        x={604}
        y={24}
        w={258}
        h={84}
        tone="blue"
        title="4. 校验从库已执行水位"
        sub="executed_gtid >= 1024 ?"
        sub2="WAIT_FOR_EXECUTED_GTID_SET(50ms)"
      />

      {/* Branch A: caught up */}
      <Arrow d="M 684 108 L 684 158" label="已追平" lx={654} ly={138} accent />
      <Box
        x={568}
        y={160}
        w={294}
        h={66}
        tone="green"
        title="直接读取只读从库返回"
        sub="享受高并发读扩展 · 零主库开销"
      />

      {/* Branch B: timeout fallback */}
      <Arrow d="M 604 86 L 468 86 L 468 158" label="50ms 超时未追平" lx={416} ly={136} warn dashed />
      <Box
        x={228}
        y={160}
        w={300}
        h={66}
        tone="coral"
        title="自动降级转发主库读取"
        sub="绝不返回旧数据或误报 404 · 守住读己之写"
      />
    </Frame>
  )
}

function VerticalSplitArchitectureDiagram() {
  return (
    <Frame width={860} height={340} title="阶段三：垂直分表（压缩行宽）与垂直分库（领域与故障隔离）">
      {/* Left: Before */}
      <rect className="dg-lane dg-lane-coral" x={16} y={16} width={218} height={308} rx={14} />
      <text className="dg-lane-label" x={30} y={38}>
        拆分前：单体全能库
      </text>
      <Box
        x={32}
        y={56}
        w={186}
        h={64}
        tone="coral"
        title="用户 + 订单 + 库存 + 日志"
        sub="全业务争抢单主 I/O"
      />
      <Box
        x={32}
        y={138}
        w={186}
        h={74}
        tone="orange"
        title="单表塞满大字段"
        sub="TEXT / JSON 占满 16KB 页"
        sub2="Buffer Pool 命中率暴跌"
      />
      <Box
        x={32}
        y={230}
        w={186}
        h={72}
        tone="neutral"
        dashed
        title="耦合痛点"
        sub="后台慢报表拖垮核心下单"
      />

      {/* Arrow */}
      <Arrow d="M 234 170 L 298 170" label="垂直拆分" lx={266} ly={159} accent />

      {/* Right Top: Vertical Table Split */}
      <rect className="dg-lane dg-lane-teal" x={300} y={16} width={544} height={116} rx={14} />
      <text className="dg-lane-label" x={316} y={37}>
        1. 垂直分表（冷热字段分离，共享同一主键）
      </text>
      <Box
        x={316}
        y={50}
        w={212}
        h={68}
        tone="teal"
        title="热主表（events）"
        sub="紧凑定长字段 · 常驻 Buffer Pool"
      />
      <Arrow d="M 528 84 L 616 84" label="详情按 PK 查" lx={572} ly={74} dashed />
      <Box
        x={618}
        y={50}
        w={210}
        h={68}
        tone="neutral"
        title="冷扩展表（event_details）"
        sub="MEDIUMTEXT / JSON 详情大字段"
      />

      {/* Right Bottom: Vertical DB Split */}
      <rect className="dg-lane dg-lane-blue" x={300} y={150} width={544} height={174} rx={14} />
      <text className="dg-lane-label" x={316} y={171}>
        2. 垂直分库（按 DDD 业务域物理隔离）+ 查询/事务重构
      </text>
      <Box x={316} y={186} w={114} h={54} tone="blue" title="用户库" sub="独立主从" />
      <Box x={442} y={186} w={114} h={54} tone="orange" title="订单库" sub="独立主从" />
      <Box x={568} y={186} w={114} h={54} tone="green" title="库存库" sub="独立主从" />
      <Box x={694} y={186} w={134} h={54} tone="purple" title="CQRS 宽表/ES" sub="CDC 汇总复杂检索" />

      <Box
        x={316}
        y={254}
        w={512}
        h={56}
        tone="neutral"
        dashed
        title="业务重构：去跨库 JOIN 与分布式事务替代"
        sub="应用层批量组装 / 快照冗余 / CQRS 宽表 · 本地消息表 / TCC / Saga"
      />
    </Frame>
  )
}

function GeneShardingLayoutDiagram() {
  return (
    <Frame width={840} height={272} title="基因法：64 位 order_id 嵌入 user_id 路由基因实现双维单片直达">
      {/* 64-bit bar label */}
      <text className="dg-lane-label" x={24} y={32}>
        64-bit 分布式 order_id 位分配结构（趋势递增 + 内嵌路由基因）
      </text>

      {/* Bit fields */}
      <Box x={24} y={44} w={68} h={58} tone="neutral" title="1 bit" sub="符号位 0" />
      <Box
        x={96}
        y={44}
        w={252}
        h={58}
        tone="blue"
        title="41 bit 时间戳"
        sub="毫秒级趋势递增（友好 B+ 树）"
      />
      <Box x={352} y={44} w={146} h={58} tone="purple" title="10 bit 机器号" sub="区分节点 / 机房" />
      <Box x={502} y={44} w={124} h={58} tone="green" title="8 bit 序列号" sub="同毫秒自增" />
      <Box
        x={630}
        y={44}
        w={186}
        h={58}
        tone="coral"
        title="4 bit user_id 基因"
        sub="取 user_id 最低 4 位"
      />

      {/* Bottom explanation & dual routing */}
      <Box
        x={24}
        y={148}
        w={236}
        h={94}
        tone="teal"
        title="场景 A：按 user_id 查我的订单"
        sub="user_id = 10023 (二进制 ...0111)"
        sub2="10023 & 0x0F = 7"
      />
      <Box
        x={294}
        y={148}
        w={248}
        h={94}
        tone="orange"
        title="场景 B：按 order_id 查订单详情"
        sub="order_id 末 4 位继承基因 0111"
        sub2="order_id & 0x0F = 7"
      />

      <Arrow d="M 723 102 L 723 126 L 418 126 L 418 146" label="嵌入路由位" lx={570} ly={120} warn />
      <Arrow d="M 260 195 L 292 195" dashed />
      <Arrow d="M 542 195 L 616 195" label="结果一致" lx={579} ly={185} accent />

      <Box
        x={618}
        y={148}
        w={198}
        h={94}
        tone="blue"
        title="精准命中 Shard 7"
        sub="双维高频点查均单片直达"
        sub2="彻底消除 16 分片广播扫描"
      />
    </Frame>
  )
}

function VirtualSlotScalingDiagram() {
  return (
    <Frame width={840} height={316} title="固定虚拟槽位（两层路由）实现 2 → 3 任意节点数无痛扩容">
      {/* Top Tier 1 */}
      <Box
        x={186}
        y={16}
        w={468}
        h={58}
        tone="teal"
        title="第一层路由（上线后永不改变）：slot = hash(user_id) % 1024"
        sub="将全量数据预先切分为 1024 个固定逻辑分片（逻辑库 / 逻辑表）"
      />

      <Arrow d="M 320 74 L 200 116" label="扩容前映射" lx={236} ly={96} />
      <Arrow d="M 520 74 L 620 116" label="扩容后映射（2 → 3 节点）" lx={612} ly={96} accent />

      {/* Left: Before (2 nodes) */}
      <rect className="dg-lane dg-lane-neutral" x={18} y={118} width={316} height={182} rx={14} />
      <text className="dg-lane-label" x={32} y={140}>
        扩容前：2 台物理实例承载全部 1024 槽位
      </text>
      <Box
        x={34}
        y={156}
        w={134}
        h={124}
        tone="blue"
        title="物理节点 A"
        sub="Slot 0 .. 511"
        sub2="512 张逻辑表"
      />
      <Box
        x={184}
        y={156}
        w={134}
        h={124}
        tone="orange"
        title="物理节点 B"
        sub="Slot 512 .. 1023"
        sub2="512 张逻辑表"
      />

      {/* Migration arrow */}
      <Arrow d="M 334 218 L 414 218" label="整表搬迁" lx={374} ly={208} accent />

      {/* Right: After (3 nodes) */}
      <rect className="dg-lane dg-lane-teal" x={416} y={118} width={406} height={182} rx={14} />
      <text className="dg-lane-label" x={430} y={140}>
        扩容后：切路由表生效，老节点直接 DROP TABLE 秒级释放空间
      </text>
      <Box
        x={432}
        y={156}
        w={116}
        h={124}
        tone="blue"
        title="节点 A"
        sub="Slot 0..341"
        sub2="DROP 已迁表"
      />
      <Box
        x={560}
        y={156}
        w={116}
        h={124}
        tone="orange"
        title="节点 B"
        sub="Slot 512..853"
        sub2="DROP 已迁表"
      />
      <Box
        x={688}
        y={156}
        w={118}
        h={124}
        tone="green"
        title="新节点 C"
        sub="Slot 342..511"
        sub2="854..1023"
      />
    </Frame>
  )
}

function SharedStoragePipelineDiagram() {
  return (
    <Frame width={860} height={366} title="云原生存算分离架构与 Page-Server 内部流水线">
      {/* Top Compute Layer */}
      <rect className="dg-lane dg-lane-blue" x={16} y={14} width={828} height={104} rx={14} />
      <text className="dg-lane-label" x={30} y={36}>
        无状态计算层（一写多读共享存储，通过 100G RDMA + 用户态协议栈内核旁路直连）
      </text>
      <Box
        x={34}
        y={48}
        w={248}
        h={58}
        tone="orange"
        title="主计算节点 RW（只写 Redo Log）"
        sub="不刷 16KB 脏页 · 无 Doublewrite"
      />
      <Arrow d="M 282 77 L 414 77" label="极轻量 Redo 通知" lx={348} ly={67} accent />
      <Box
        x={416}
        y={48}
        w={196}
        h={58}
        tone="teal"
        title="只读节点 RO-1"
        sub="1~10ms 延迟 · 秒级弹出"
      />
      <Box x={628} y={48} w={198} h={58} tone="teal" title="只读节点 RO-N" sub="Read(PageID, ReadLSN)" />

      {/* Network arrows down */}
      <Arrow d="M 158 118 L 158 156" label="仅发轻量 Redo Log + LSN" lx={244} ly={141} accent />
      <Arrow d="M 628 156 L 628 118" label="按需返回指定 LSN 数据页" lx={722} ly={141} dashed />

      {/* Bottom Storage Layer */}
      <rect className="dg-lane dg-lane-teal" x={16} y={158} width={828} height={194} rx={14} />
      <text className="dg-lane-label" x={30} y={180}>
        专用分布式存储层（Page-Server · 10GB 切片跨 3 AZ 多副本：4/6 Quorum 或 ParallelRaft）
      </text>

      {/* Foreground fast path */}
      <Box
        x={34}
        y={194}
        w={158}
        h={58}
        tone="green"
        title="1. Incoming Queue"
        sub="接收带 LSN 的日志"
      />
      <Arrow d="M 192 223 L 230 223" accent />
      <Box
        x={232}
        y={194}
        w={206}
        h={58}
        tone="green"
        title="2. 顺序追加落盘 → ACK"
        sub="前台关键路径到此结束！"
      />

      {/* Async background path */}
      <Arrow d="M 335 252 L 335 278" label="后台异步" lx={370} ly={268} dashed />
      <Box
        x={34}
        y={280}
        w={174}
        h={58}
        tone="neutral"
        title="3. P2P Gossip 补洞"
        sub="副本间自动补齐丢包日志"
      />
      <Arrow d="M 208 309 L 240 309" dashed />
      <Box
        x={242}
        y={280}
        w={188}
        h={58}
        tone="purple"
        title="4. Sort & Group"
        sub="按 LSN 排序 / PageID 分组"
      />
      <Arrow d="M 430 309 L 466 309" accent />
      <Box
        x={468}
        y={280}
        w={170}
        h={58}
        tone="blue"
        title="5. Coalesce 页物化"
        sub="基础页 + 日志 → 16KB 页"
      />
      <Arrow d="M 638 309 L 670 309" dashed />
      <Box
        x={672}
        y={280}
        w={154}
        h={58}
        tone="neutral"
        title="6. 备份 / GC / Scrub"
        sub="PITR 与 CRC 坏块自愈"
      />

      {/* Read coalescing shortcut */}
      <Box
        x={468}
        y={194}
        w={358}
        h={58}
        tone="blue"
        dashed
        title="按需读路径：Read(PageID, ReadLSN)"
        sub="若后台未物化完毕，内存中即时合并日志拼出精确版本页"
      />
    </Frame>
  )
}

function NewsqlMultiraftDiagram() {
  return (
    <Frame width={840} height={354} title="原生分布式 NewSQL（Shared-Nothing）Multi-Raft 与读写卸载架构">
      {/* Top Row: Compute + PD */}
      <Box
        x={20}
        y={18}
        w={462}
        h={70}
        tone="teal"
        title="无状态 SQL 计算层（TiDB / 计算节点 × N）"
        sub="挂载 LVS/NLB 水平扩容 · 执行 Percolator 2PC / Async Commit / 1PC"
      />
      <Arrow d="M 482 53 L 542 53" label="路由 / TSO" lx={512} ly={44} accent />
      <Box
        x={544}
        y={18}
        w={276}
        h={70}
        tone="purple"
        title="全局调度与授时中心（PD / TSO）"
        sub="分配全局单调时间戳 · 自动 Split / Rebalance"
      />

      {/* Connectors down */}
      <Arrow d="M 190 88 L 190 128" label="并发写 / 强一致读" lx={128} ly={112} accent />
      <Arrow d="M 380 88 L 380 128" label="Follower / Stale Read" lx={450} ly={112} dashed />

      {/* Middle Row: Multi-Raft Storage Nodes + HTAP */}
      <rect className="dg-lane dg-lane-blue" x={20} y={130} width={564} height={122} rx={14} />
      <text className="dg-lane-label" x={34} y={151}>
        Multi-Raft 行存节点集群（将大表切成数万个 96MB Region，Leader 均匀打散）
      </text>
      <Box
        x={34}
        y={164}
        w={168}
        h={74}
        tone="orange"
        title="Store 1 (LSM-Tree)"
        sub="Region A [Leader]"
        sub2="Region B [Follower]"
      />
      <Box
        x={218}
        y={164}
        w={168}
        h={74}
        tone="blue"
        title="Store 2 (LSM-Tree)"
        sub="Region B [Leader]"
        sub2="Region C [Follower]"
      />
      <Box
        x={402}
        y={164}
        w={168}
        h={74}
        tone="green"
        title="Store 3 (LSM-Tree)"
        sub="Region C [Leader]"
        sub2="Region A [Follower]"
      />

      {/* HTAP Learner */}
      <Arrow d="M 584 196 L 626 196" label="Learner" lx={605} ly={186} accent />
      <Box
        x={628}
        y={130}
        w={192}
        h={122}
        tone="purple"
        title="独立列存 HTAP 节点"
        sub="Raft Learner 非投票副本"
        sub2="隔离分析 · 不拖慢写多数派"
      />

      {/* Bottom strip: Micro optimizations */}
      <Box
        x={20}
        y={270}
        w={800}
        h={68}
        tone="neutral"
        dashed
        title="高吞吐核心：单组 Raft 流水线魔改 + 读链路卸载"
        sub="写优化：Batch 组提交 · Pipeline 连续发送 · Parallel Append · Async Apply · BatchSystem 线程池与冷 Region 休眠"
        sub2="读优化：ReadIndex / LeaseRead / Follower Read / MVCC Stale Read（零 TSO 与零 Leader RTT）"
      />
    </Frame>
  )
}

const diagrams: Record<string, () => ReactNode> = {
  'evolution-roadmap': EvolutionRoadmapDiagram,
  'buffering-pipeline': BufferingPipelineDiagram,
  'cache-defense-layers': CacheDefenseLayersDiagram,
  'cdc-cache-invalidation': CdcCacheInvalidationDiagram,
  'multi-az-ha-topology': MultiAzHaTopologyDiagram,
  'gtid-session-consistency': GtidSessionConsistencyDiagram,
  'vertical-split-architecture': VerticalSplitArchitectureDiagram,
  'gene-sharding-layout': GeneShardingLayoutDiagram,
  'virtual-slot-scaling': VirtualSlotScalingDiagram,
  'shared-storage-pipeline': SharedStoragePipelineDiagram,
  'newsql-multiraft-architecture': NewsqlMultiraftDiagram,
}

export const Diagram = memo(function Diagram({ name, caption }: DiagramProps) {
  const render = diagrams[name]
  if (!render) {
    return (
      <figure className="diagram-card">
        {caption && <figcaption className="diagram-head">{caption}</figcaption>}
        <div className="diagram-canvas">
          <p>未找到图表定义：{name}</p>
        </div>
      </figure>
    )
  }
  return (
    <figure className="diagram-card">
      {caption && <figcaption className="diagram-head">{caption}</figcaption>}
      <div className="diagram-canvas">{render()}</div>
    </figure>
  )
})
