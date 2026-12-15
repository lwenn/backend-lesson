import { byId, modules } from '../data/course'
import { entries } from '../data/library'

// The original numeric bookmarks refer to the module order before the curriculum expansion.
const legacy = [
  'go',
  'networking',
  'databases',
  'redis',
  'auth',
  'messaging',
  'analytics',
  'testing',
  'deployment',
  'observability',
  'kubernetes',
  'kubernetes',
]
export function resolveRoute(hash: string) {
  const [name, arg] = hash.slice(1).split('/')
  const chapter = name === 'read' ? byId.get(arg) : undefined
  const slug = /^\d+$/.test(arg) ? legacy[Number(arg) - 1] : arg
  const module = chapter
    ? modules[chapter.m]
    : name === 'module'
      ? modules.find((m) => m.slug === slug)
      : undefined
  const entry = name === 'library' ? entries.find((e) => e.slug === arg) : undefined
  const page = chapter
    ? 'read'
    : module
      ? 'module'
      : name === 'labs' || name === 'records' || name === 'library'
        ? name
        : 'home'
  const title =
    chapter?.title ??
    module?.title ??
    entry?.name ??
    (page === 'labs'
      ? '项目实战'
      : page === 'records'
        ? '学习记录'
        : page === 'library'
          ? '组件库'
          : 'Go 服务端开发指南')
  return { chapter, module, page, title, entry }
}
export type Route = ReturnType<typeof resolveRoute>
