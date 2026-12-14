export interface Section {
  heading: string
  content: string
  code?: { lang: string; filename: string; content: string }
  table?: { headers: string[]; rows: string[][] }
}
interface Lesson {
  id: string
  title: string
  summary: string
  sections: Section[]
  refs: [string, string][]
  requirements?: string[]
  pitfalls?: string[]
  extra?: boolean
  experiment?: { title: string; steps: string[] }
  checklist?: { id: string; text: string }[]
  isMilestone?: boolean
  milestoneBadge?: string
}
interface ModuleData {
  title: string
  summary: string
  goal: string
  icon: string
  tone: string
  chapters: Lesson[]
  quiz: [string, string[], number, string]
}

// Keep file order stable: the original module links are one-based.
const files = import.meta.glob<ModuleData>('./modules/*.json', { eager: true, import: 'default' })
export const modules = Object.keys(files)
  .sort()
  .map((key, id) => {
    const module = files[key]
    return {
      ...module,
      id,
      chapters: module.chapters.map((c, j) => ({ ...c, m: id, j, lab: !!c.checklist })),
    }
  })
export type CourseModule = (typeof modules)[number]
export type Chapter = CourseModule['chapters'][number]
export const chapters = modules.flatMap((m) => m.chapters)
export const byId = new Map(chapters.map((c) => [c.id, c]))
export const labs = chapters.filter((c) => c.lab)
export const theory = chapters.filter((c) => !c.lab)
export const allChecks = labs.flatMap((c) => c.checklist ?? [])
export const pad = (n: number) => String(n).padStart(2, '0')
export const readLink = (c: Chapter) => '#read/' + c.id
export const moduleLink = (m: CourseModule) => '#module/' + (m.id + 1)
