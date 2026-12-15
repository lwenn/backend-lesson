import { library } from 'virtual:course'
export type Entry = (typeof library)[number]
export const categories = [
  'Web 与工程化',
  '数据库与缓存',
  '消息与任务',
  '微服务与治理',
  '测试与可观测性',
]
export const levels = ['必修', '进阶', '选修']
export const entries = [...library].sort(
  (a, b) =>
    categories.indexOf(a.category) - categories.indexOf(b.category) ||
    levels.indexOf(a.level) - levels.indexOf(b.level) ||
    a.name.localeCompare(b.name, 'en'),
)
export const toolLink = (tool: Entry) => '#library/' + tool.slug
export function findEntries(query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/)
  return entries.filter((e) =>
    terms.every((word) =>
      [e.name, e.slug, e.category, e.summary, e.level, e.docs].join(' ').toLowerCase().includes(word),
    ),
  )
}
