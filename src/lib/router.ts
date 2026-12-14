import { byId, modules } from '../data/course'
export function resolveRoute(hash: string) {
  const [name, arg] = hash.slice(1).split('/')
  const chapter = name === 'read' ? byId.get(arg) : undefined
  const module = chapter
    ? modules[chapter.m]
    : name === 'module' && /^\d+$/.test(arg)
      ? modules[Number(arg) - 1]
      : undefined
  const page = chapter
    ? 'read'
    : module
      ? 'module'
      : name === 'labs' || name === 'records'
        ? name
        : 'home'
  const title =
    chapter?.title ??
    module?.title ??
    (page === 'labs' ? '项目实战' : page === 'records' ? '学习记录' : 'Go 服务端开发指南')
  return { chapter, module, page, title }
}
export type Route = ReturnType<typeof resolveRoute>
