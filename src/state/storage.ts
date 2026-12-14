import { allChecks, byId, chapters, type Chapter } from '../data/course'

export const storageKey = 'goticket-handbook-3'
export const backupFormat = 'goticket-v3'
export interface StudyState {
  done: string[]
  checks: string[]
  stars: string[]
  history: string[]
  notes: Record<string, string>
  theme: 'dark' | 'light'
  layout: 'grid' | 'list'
}
const checkIds = new Set(allChecks.map((c) => c.id))
const fields = ['done', 'checks', 'stars', 'history'] as const

export function sanitize(value: unknown): StudyState {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<StudyState>
  const state: StudyState = {
    done: [],
    checks: [],
    stars: [],
    history: [],
    notes: {},
    theme: raw.theme === 'dark' ? 'dark' : 'light',
    layout: raw.layout === 'list' ? 'list' : 'grid',
  }
  for (const key of fields) {
    const items = raw[key]
    const known = key === 'checks' ? checkIds : byId
    if (Array.isArray(items)) state[key] = [...new Set(items.filter((id) => known.has(id)))]
  }
  for (const [id, note] of Object.entries(raw.notes ?? {})) {
    if (byId.has(id) && typeof note === 'string' && note.trim()) state.notes[id] = note.slice(0, 30000)
  }
  return state
}
export function parseBackup(raw: string) {
  const value = JSON.parse(raw)
  if (value?.format !== backupFormat || !fields.every((k) => Array.isArray(value.state?.[k])))
    throw new Error('无效备份')
  return sanitize(value.state)
}
export function isDone(state: StudyState, c: Chapter) {
  return c.checklist ? c.checklist.every((t) => state.checks.includes(t.id)) : state.done.includes(c.id)
}
export function resume(state: StudyState) {
  const recent = byId.get(state.history[0])
  if (recent && !isDone(state, recent)) return recent
  return (
    chapters.find((c) => !c.extra && !isDone(state, c)) ??
    chapters.find((c) => !isDone(state, c)) ??
    chapters[0]
  )
}
