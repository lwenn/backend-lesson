import { chapters, modules, byId } from '../data/course'
import type { StudyState } from '../state/storage'
const normalize = (s: string) => s.toLowerCase().replace(/[\s._\-/]/g, '')
const extraTerms: Record<string, string> = {
  otel: 'otel otlp',
  collector: 'opentelemetry otel',
  graf: 'grafana 仪表盘 dashboard',
  prom: 'prometheus promql',
  helm: 'chart',
  argo: 'argocd gitops',
  rocket: 'rocketmq 消息队列 mq',
  kafka: '消息队列 mq',
  ch: '列数据库 列式 OLAP clickhouse',
  redis: '缓存',
  mysql: '数据库 innodb',
  outbox: '事务发件箱',
  'db-evolution-roadmap': '数据库演进 高并发 单机 削峰',
  'db-cache-architecture': '穿透 击穿 雪崩 一致性 cache-aside cdc',
  'db-read-write-splitting': '读写分离 一主多从 multi-az failover 脑裂 writeset',
  'db-vertical-splitting': '垂直分库 垂直分表 钟摆效应 cqrs',
  'db-horizontal-sharding': '水平分片 分库分表 基因法 虚拟槽位 倍增扩容 一致性哈希',
  'db-shared-storage': '存算分离 aurora polardb tdsql-c rdma page-server',
  'db-newsql-multiraft': 'newsql tidb oceanbase multi-raft pipeline batch',
  'db-distributed-reads-and-selection': 'follower-read stale-read learner tso 选型',
}
const index = chapters.map((c) => ({
  c,
  title: normalize(c.title + ' ' + (extraTerms[c.id] ?? '')),
  content: normalize(
    [
      c.summary,
      c.sections.map((s) => [s.heading, s.content]),
      c.refs.map(([title]) => title),
      c.checklist?.map((s) => s.text),
    ].join(),
  ),
  group: normalize(
    modules[c.m].title + modules[c.m].summary + (modules[c.m].slug === 'kubernetes' ? 'k8s' : ''),
  ),
}))
export function search(query: string, { history, notes }: StudyState) {
  const words = query.trim().split(/\s+/).map(normalize).filter(Boolean)
  if (!words.length)
    return {
      label: history.length ? '最近学习' : '推荐章节',
      hits: (history.length ? history.slice(0, 6) : ['0.1', 'mysql', 'kafka', 'ch', 'prom', 'argo']).map(
        (id) => byId.get(id)!,
      ),
    }
  const hits = index
    .map(({ c, title, content, group }) => ({
      c,
      score: words.reduce(
        (sum, w) =>
          sum +
          (title.includes(w)
            ? 30
            : normalize(notes[c.id] ?? '').includes(w)
              ? 15
              : content.includes(w)
                ? 10
                : group.includes(w)
                  ? 5
                  : -Infinity),
        0,
      ),
    }))
    .filter((item) => item.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.c)
  return { label: '找到 ' + hits.length + ' 节课程', hits }
}
