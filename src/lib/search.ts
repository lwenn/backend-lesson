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
}
const index = chapters.map((c) => ({
  c,
  title: normalize(c.title + ' ' + (extraTerms[c.id] ?? '')),
  content: normalize(
    [
      c.summary,
      c.requirements,
      c.sections.map((s) => [s.heading, s.content, s.code?.content, s.table?.rows, s.table?.headers]),
      c.pitfalls,
      c.experiment?.steps,
      c.checklist?.map((s) => s.text),
    ].join(),
  ),
  group: normalize(modules[c.m].title + modules[c.m].summary + (c.m === 10 ? 'k8s' : '')),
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
